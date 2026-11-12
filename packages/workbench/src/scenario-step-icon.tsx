import {Braces,CheckCheck,Clock3,Download,Repeat2,Send,Unplug,Variable,Waypoints,Wifi} from 'lucide-react';
import './scenario-step-icon.css';

const stepIcons:Record<string,typeof Send>={connect:Wifi,disconnect:Unplug,send:Send,rawSend:Braces,wait:Download,delay:Clock3,waitState:Clock3,extract:Variable,assert:CheckCheck,loop:Repeat2,periodic:Repeat2,generateLocation:Waypoints};

/** Keep the editor, add-step menu and authoring reference visually consistent. */
export function ScenarioStepIcon({type}:{type:string}){
 const Icon=stepIcons[type]??Braces;
 return <Icon size={14} className={`scenario-step-icon scenario-step-icon-${type}`} aria-hidden="true"/>;
}
