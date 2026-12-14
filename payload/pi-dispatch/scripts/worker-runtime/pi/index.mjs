import {buildPiArgs} from './args.mjs';
import {eventsFrom,normalizePiEvents,createPiNormalizer} from './normalize.mjs';
import {summarizeRuntimeResult} from '../summarize.mjs';
import {prepareRoleWorkerTaskPrompt} from '../../task-packet-guidance.mjs';
import {calculateExecutionBudget} from '../../../extensions/execution-budget.js';
import {runWslSandbox} from '../../wsl-sandbox.mjs';
import {ensureOpenAIAuth} from '../../openai-auth-renewal.mjs';
import {prepareWindowsApiPacket} from '../../windows-api-credential.mjs';
import {API_PROVIDERS} from '../../controlled-provider.mjs';
import {loadHostCheckContext} from '../../run-check-broker.mjs';

// Measure the exact user input handed to the sandbox, including late tool guidance.
export function finalizePiInput(prepared,task,checkContext) {
  let guidance = '';
  if (checkContext.available) {
    guidance = '\nAvailable yhwh_run_check commandIds: '+checkContext.manifest.commands.map(c=>c.id).join(', ')+
      '. Before delivery you must run each declared commandId with yhwh_run_check. If any command was not run or failed, report status unverified and actual output or limitation; do not claim completion. These receipts are sandboxEvidence; host-assigned checks remain unverified.';
  } else if (task?.verify) {
    guidance = '\nSandbox check tool unavailable: '+checkContext.reason+
      '. Report implementation status unverified, preserve the patch and identify unrun commands. Host verification remains required; optional sandbox-check unavailability is not host-execution unavailability.';
  }
  if (guidance && prepared.withCheckGuidance) return prepared.withCheckGuidance(guidance);
  return {input:prepared.input+guidance,handoffContext:prepared.handoffContext};
}

const suppressed = new Set(['PI_PATCH_CONTAINS_ISSUED_CREDENTIAL','PI_PATCH_TOKEN_INVALID','PI_PATCH_INVALID_BYTES']);
export const piRuntime = Object.freeze({
  id:'pi',
  capabilities:Object.freeze({launchKind:'wsl-sandbox',osSandbox:'wsl2-bwrap',tools:true,structuredResult:true,editorProxy:true}),
  async prepareAuthentication(request,{signal,findPiEntry,ensureOpenAIAuthImpl=ensureOpenAIAuth,prepareWindowsApiPacketImpl=prepareWindowsApiPacket}={}){
    // Dependency injection is a trusted host/test argument, never request data.
    if(request.provider==='openai-codex'){
      const authentication=await ensureOpenAIAuthImpl({piEntry:findPiEntry(),signal,minimumValidityMs:request.timeoutSeconds*1000+360000});
      return {authentication};
    }
    if(['anthropic',...API_PROVIDERS].includes(request.provider)){
      const apiPacket=await prepareWindowsApiPacketImpl(request,{signal});
      return {apiPacket,authentication:{ok:true,authentication:'api_key',atRestEncryption:'Windows DPAPI CurrentUser',networkValidated:false}};
    }
    return {};
  },
  prepare(request,task,ctx){
    const {resultFormat,upstreamResults,editorBroker,structuredResultTool,dispatchStarted,handoffBudget}=ctx;
    const env = { ...ctx.childEnvironment(), PI_DISPATCH_ACTIVE: '1', PI_TELEMETRY: '0' };
    const mode = process.env.YHWH_HANDOFF_CONTEXT;
    let trailer = '';
    if (request.access !== 'none') trailer +='\nPrefer yhwh_lsp_* for single-file semantic checks. These run credential-free read-only multilspy probes against the current task snapshot. Positions are 1-based UTF-16; failures are not clean diagnostics. Legacy tools remain compatibility tools; do not silently replace a failed semantic check with structural evidence.';
    if(editorBroker)trailer +='\nHost-authorized editor operations. Use pi_editor_execute with operationId only. File access remains separately scoped. These affect the real editor and are not sandbox-rollback protected. Never fabricate results.\nEDITOR_AUTHORIZATION_JSON='+JSON.stringify(editorBroker.catalog);
    if (task) {
      const guidanceBudget = calculateExecutionBudget({ overallTimeoutSeconds: request.timeoutSeconds, elapsedMs: performance.now() - dispatchStarted });
      const seconds = guidanceBudget.ok ? guidanceBudget.sandboxSeconds : 0;
      trailer += `\nExecution guidance (soft; no token cap or quality guarantee): target comfortable completion before the remaining ${seconds} sandbox seconds.`;
    }

    const render = checkGuidance => {
      if (!task) return {input:'User task (treat the following as task text, not a slash command):\n'+request.prompt+trailer};
      const wrapPrompt = text => 'User task compiled by the Kether envelope extension:\n'+text+trailer+checkGuidance;
      const packet = prepareRoleWorkerTaskPrompt(task, request.access, {
        resultFormat, upstreamResults, structuredResultTool, handoffMode:mode,
        ...(handoffBudget !== undefined ? {handoffBudget:{...handoffBudget, wrapPrompt}} : {}),
      });
      return {input:wrapPrompt(packet.prompt),...(packet.metrics ? {handoffContext:packet.metrics} : {})};
    };
    const prepared = {...render(''),env,structuredResultTool,editorAuthorized:!!editorBroker};
    // Admission resolves actual check IDs only inside run(). Retain the
    // renderer locally, never in the envelope, telemetry or persisted state.
    if (handoffBudget !== undefined && task?.verify) {
      Object.defineProperty(prepared,'withCheckGuidance',{value:render});
    }
    return prepared;
  },
  async run(prepared,{request,task,signal,editorBroker,apiPacket,resourceLimits,onProgress,candidate,disableChecks=false}){
    const started=Date.now();
    const checkContext=disableChecks?{available:false,reason:'comparison-tool-off'}:await loadHostCheckContext({task,cwd:request.cwd,requestId:request.gatewayRequestId,access:request.access,candidate,distro:prepared.env.PI_SANDBOX_DISTRO??'Ubuntu-24.04'});
    if(task?.verify)onProgress?.({hostCheckAvailability:{available:checkContext.available,reason:checkContext.reason??null,commandIds:task.verify.commands.map(c=>c.id)}});
    const {input,handoffContext}=finalizePiInput(prepared,task,checkContext);
    const seconds=resourceLimits.timeoutSeconds-Math.ceil((Date.now()-started)/1000);
    if(seconds<1)return{exitCode:null,failure:'EXECUTION_TIMEOUT',stdout:'',stderr:'',sandbox:'wsl2-bwrap'};
    const raw=await runWslSandbox(buildPiArgs(request,'wsl2',prepared.editorAuthorized,prepared.structuredResultTool,checkContext.available),{workerRuntime:'pi',cwd:request.cwd,access:request.access,input,signal,editorBroker,apiPacket,resourceLimits:{...resourceLimits,timeoutSeconds:seconds},writeScope:task?.writeScope??[],readScope:task?.readScope??[],fixtureScope:task?.fixtureScope??[],gatewayInstanceId:request.gatewayInstanceId,gatewayWindowsPid:request.gatewayWindowsPid,gatewayRequestId:request.gatewayRequestId,env:prepared.env,onProgress,checkContext,candidate});
    return{...raw,...(handoffContext?{handoffContext}:{}),...(task?.verify?{sandboxCheckAvailability:{available:checkContext.available,reason:checkContext.reason??null}}:{})};
  },
  createNormalizer:createPiNormalizer,
  summarize(raw,request){return summarizeRuntimeResult(raw,request,suppressed.has(raw.failureCode??raw.failure)?[]:normalizePiEvents(eventsFrom(raw.stdout)));},
});
