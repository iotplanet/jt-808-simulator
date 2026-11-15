import {LocalizedError} from './localization.ts';
import {applyEdits,format,parseTree,printParseErrorCode,type ParseError} from 'jsonc-parser';

export type CodeLanguage='json'|'hex'|'text';

// 只修改空白，不把精确数字、前导零字符串或转义文本重新序列化。
export function formatJsonText(text:string):string {
  const errors:ParseError[]=[];
  parseTree(text,errors,{allowTrailingComma:false,disallowComments:true});
  if(errors.length){
    const error=errors[0];
    const preceding=text.slice(0,error.offset).split('\n');
    throw new LocalizedError('editors:parseError',{line:preceding.length,column:preceding.at(-1)!.length+1,code:printParseErrorCode(error.error)});
  }
  return applyEdits(text,format(text,undefined,{tabSize:2,insertSpaces:true,eol:'\n'}));
}
