import {useState,type ReactNode} from 'react';
import {I18nextProvider,Trans,useTranslation} from 'react-i18next';
import {I18nProvider} from 'react-aria-components';
import {currentLanguage,initializeWorkbenchLanguage,translate,workbenchI18n} from './localization';

export function useWorkbenchTranslation(){
 useTranslation(undefined,{i18n:workbenchI18n,useSuspense:false});
 return {t:translate,language:currentLanguage()};
}
function ComponentLanguage({children}:{children:ReactNode}){
 const {language}=useWorkbenchTranslation();
 return <I18nProvider locale={language}>{children}</I18nProvider>;
}
/** Keep this provider above authentication; selecting a language never remounts children. */
export function WorkbenchLanguageProvider({children}:{children:ReactNode}){
 useState(initializeWorkbenchLanguage);
 return <I18nextProvider i18n={workbenchI18n}><ComponentLanguage>{children}</ComponentLanguage></I18nextProvider>;
}

/** Only trusted resource markup can create these controlled inline components. */
export function LocalizedCode({id,values}:{id:string;values?:Record<string,unknown>}){
 useWorkbenchTranslation();
 return <Trans i18n={workbenchI18n} i18nKey={id} values={values} components={{code:<code/>}}/>;
}
