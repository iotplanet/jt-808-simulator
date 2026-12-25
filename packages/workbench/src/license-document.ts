export const licenseFile='THIRD_PARTY_LICENSES.txt';

export function parseLicenses(text:string){
 const headings=[...text.matchAll(/^===== (Project|npm|Rust|Native) \| ([^|\r\n]+) \| ([^|\r\n]+) \| ([^|\r\n]+) =====\r?$/gm)];
 const sections=headings.map(([title,kind,name,version,license],index)=>({
  title,kind,name,version,license,
  body:text.slice(headings[index].index!+title.length,headings[index+1]?.index).trim(),
 }));
 if(headings[0]?.index!==0 || sections[0]?.name!=='JT808 Simulator'|| sections[1]?.name!=='NOTICE'||sections.some(section=>!section.body))
  throw new Error('Invalid license document');
 return sections;
}
