import { createRoot } from "react-dom/client";
import {useEffect,useState} from "react";
import { Workbench,createWebAdapter,browserTransport } from "@jt808/workbench";
import "./session.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
const adapter=createWebAdapter(browserTransport());
function WebHost(){
  const [authenticated,setAuthenticated]=useState<boolean|null>(null);const [password,setPassword]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);
  useEffect(()=>{const expired=()=>setAuthenticated(false);window.addEventListener("jt808-auth-required",expired);void fetch("/api/v1/session").then(response=>setAuthenticated(response.ok)).catch(()=>{setAuthenticated(false);setError("无法连接模拟器服务。");});return()=>window.removeEventListener("jt808-auth-required",expired);},[]);
  async function login(event:React.FormEvent){event.preventDefault();setBusy(true);setError("");try{const response=await fetch("/api/v1/session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});if(!response.ok){const detail=await response.json();throw new Error(detail.message??"登录失败");}setPassword("");setAuthenticated(true);}catch(error){setError(error instanceof Error?error.message:String(error));}finally{setBusy(false);}}
  async function logout(){const response=await fetch("/api/v1/session",{method:"DELETE"});if(response.ok)setAuthenticated(false);}
  if(authenticated===null)return <div className="session-screen">正在连接共享工作区…</div>;
  if(authenticated)return <Workbench adapter={adapter} onLogout={()=>void logout()}/>;
  return <div className="session-screen"><form className="session-card" onSubmit={event=>void login(event)}><span className="eyebrow">JT808 SIMULATOR / WEB</span><h1>连接共享工作区</h1><p>808 连接由服务器执行。所有登录浏览器共享任务和控制权，退出登录后任务继续运行。</p><label>共享访问密码<input autoFocus type="password" autoComplete="current-password" value={password} onChange={event=>setPassword(event.target.value)} required/></label>{error&&<p role="alert">{error}</p>}<button disabled={busy}>{busy?"正在登录…":"登录工作台"}</button></form></div>;
}
createRoot(root).render(<WebHost/>);

