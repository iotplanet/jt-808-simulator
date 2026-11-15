import type {SimulatorError} from './contracts';
import {diagnosticPresentation} from './diagnostic-presentation';
import {useWorkbenchTranslation} from './localization-react';
import {Details} from './ui';
import {CodeEditor} from './code-editor';

/** Keep external diagnostics intact while the summary follows the selected language. */
export function DiagnosticDetails({error,stateId='diagnostic'}:{error:SimulatorError;stateId?:string}){
 const {t}=useWorkbenchTranslation(),presentation=diagnosticPresentation(error);
 return <><p>{presentation.message}</p><Details stateId={stateId} summary={t('diagnostics:original')}><CodeEditor stateId={`${stateId}:source`} label={t('diagnostics:original')} readOnly rows={6} value={presentation.detail}/></Details></>;
}
