import {StreamLanguage} from '@codemirror/language';

export const hexLanguage=StreamLanguage.define({
  token(stream){
    if(stream.eatSpace())return null;
    if(stream.match(/(?:7[eEdD])/))return 'keyword';
    if(stream.match(/[0-9a-fA-F]{2}/))return 'number';
    stream.next();return 'invalid';
  },
});
