import type {AccountConnection,AccountContext} from './project-contracts.ts';

export interface LoginPreference {username:string;remember:boolean}
type PreferenceStorage=Pick<Storage,'getItem'|'setItem'>;
const preferenceKey='jt808.keep-login';
const deviceStorage:PreferenceStorage={getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)};

/** Only form preferences live here. Session credentials stay in the host. */
export function readLoginPreference(storage:PreferenceStorage=deviceStorage):LoginPreference {
 try {
  const value=JSON.parse(storage.getItem(preferenceKey)??'null');
  if(value&&typeof value.username==='string'&&value.username.length<=64&&typeof value.remember==='boolean')return {username:value.username,remember:value.remember};
 }catch{/* A disabled or corrupt preference must never prevent signing in. */}
 return {username:'',remember:false};
}

export async function loginWithPreference(connection:AccountConnection,username:string,password:string,remember:boolean,storage:PreferenceStorage=deviceStorage):Promise<AccountContext> {
 const account=await connection.login(username,password,remember);
 try {storage.setItem(preferenceKey,JSON.stringify({username:account.session.user.username,remember}));}catch{/* The host has already signed in successfully. */}
 return account;
}
