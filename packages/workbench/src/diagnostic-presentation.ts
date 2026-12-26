import type {SimulatorError} from './contracts.ts';
import {translate,workbenchI18n} from './localization.ts';

const localValidationKeys=new Set(['projects:invalidScenario','projects:invalidRetention','projects:invalidAdvanced','projects:invalidConfiguration']);
const rangeReasons:Record<string,readonly string[]>={
 'terminals:rangeDigits':[], 'terminals:rangeWidth':['version','width','length'],
 'terminals:rangeCount':[], 'terminals:rangeOverflow':['count','width','version'],
 'terminals:reversedRange':[], 'terminals:rangeCapacityError':['capacity','count'],
};
const codes:Record<string,{key:string;params:readonly string[]}>={
 'account.authentication':{key:'accountAuthentication',params:[]},
 'session.expired':{key:'sessionExpired',params:[]},
 'session.changed':{key:'sessionChanged',params:[]},
 'project.revisionConflict':{key:'revisionConflict',params:[]},
 'resource.conflict':{key:'resourceConflict',params:[]},
 'project.terminalCapacity':{key:'terminalCapacity',params:['requested','limit','available']},
 'project.phoneOccupied':{key:'phoneOccupied',params:['phone','target']},
 'project.phoneOverlap':{key:'phoneOverlap',params:['phone','target','previous','current']},
 'control.conflict':{key:'controlConflict',params:[]},
 'file.uploadLimit':{key:'uploadLimit',params:[]},
 'file.operationFailed':{key:'fileOperation',params:[]},
 'import.invalid':{key:'importInvalid',params:[]},
 'subscription.disconnected':{key:'subscriptionLost',params:[]},
 'transport.unavailable':{key:'transportUnavailable',params:[]},
 'project.selectionUnavailable':{key:'projectSelection',params:[]},
 'project.runRequired':{key:'runRequired',params:[]},
 'packet.unavailable':{key:'packetUnavailable',params:[]},
 'packet.terminalMismatch':{key:'packetMismatch',params:[]},
 'project.contextRequired':{key:'projectContext',params:[]},
 'interaction.busy':{key:'manualBusy',params:[]},
 'project.missingTransportPort':{key:'missingTransportPort',params:['index','transport']},
 'control.pending':{key:'controlPending',params:[]},
};

/** Localization is presentation only. Raw diagnostics never become lookup keys. */
export function diagnosticPresentation(error:SimulatorError){
 const recovery=error.code==='project.recoveryRequired'||Boolean(error.path?.startsWith('execution.recovery'));
 const categoryKey=`diagnostics:categories.${error.category}`;
 const category=translate(workbenchI18n.exists(categoryKey)?categoryKey:'diagnostics:categories.unknown');
 const title=translate(recovery?'diagnostics:recoveryTitle':error.category==='conflict'?'diagnostics:conflict':error.category==='configuration'?'diagnostics:checkConfiguration':error.category==='network'?'diagnostics:network':error.category==='timeout'?'diagnostics:timeout':'diagnostics:title');
 const known=error.code&&Object.hasOwn(codes,error.code)?codes[error.code]:undefined;
 const complete=known&&known.params.every(key=>typeof error.messageParams?.[key]==='string');
 let localMessage:string|undefined;
 const localKey=error.code?.startsWith('validation.')?error.code.slice('validation.'.length):undefined;
 if(localKey&&localValidationKeys.has(localKey))localMessage=translate(localKey,error.messageParams);

 const params=error.messageParams;
 if(error.code==='validation.groupRange'&&params&&Object.hasOwn(rangeReasons,params.reason)&&['index',...rangeReasons[params.reason]].every(key=>typeof params[key]==='string')){
  localMessage=translate('terminals:rangeIssue',{...params,name:params.name?`（${params.name}）`:'',message:translate(params.reason,params)});
 }
 const message=localMessage??(recovery?translate('diagnostics:recovery'):complete?translate(`diagnostics:${known.key}`,error.messageParams):translate('diagnostics:unknown',{category}));
 return {title,message,detail:JSON.stringify(error,null,2),recovery};
}
