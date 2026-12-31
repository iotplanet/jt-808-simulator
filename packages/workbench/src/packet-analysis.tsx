import {createContext,useContext} from 'react';
import {FlaskConical} from 'lucide-react';
import type {Edition,TimelineEntry} from './contracts';
import type {LabSource} from './project-contracts';
import {useWorkbenchTranslation} from './localization-react';
import {packetContent,packetDocumentName} from './terminal-traffic';
import {Button} from './ui';

export const PacketAnalysis=createContext<((source:LabSource,name:string)=>void)|undefined>(undefined);

export function AnalyzePacketButton({entry,packet,phoneNumber,version}:{
 entry:TimelineEntry;packet:ReturnType<typeof packetContent>;phoneNumber:string;version:Edition;
}){
 const analyze=useContext(PacketAnalysis);
 const {t}=useWorkbenchTranslation();
 if(!analyze||!packet.hasWire||!phoneNumber||!version)return null;
 return <Button tone="accent" onPress={()=>analyze(
  {format:'hex',version,text:packet.frames.join('\n')},packetDocumentName(entry,phoneNumber)
 )}><FlaskConical size={14}/>{t('lab:analyze')}</Button>;
}
