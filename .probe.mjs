import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
for (const l of fs.readFileSync('.env.local','utf8').split(/\r?\n/)) { const i=l.indexOf('='); if(i>0&&!l.startsWith('#')){const k=l.slice(0,i).trim();let v=l.slice(i+1).trim().replace(/^["']|["']$/g,''); process.env[k]??=v;} }
const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
const sb=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,key,{auth:{persistSession:false},global:key.startsWith('sb_secret_')?{fetch:(u,i={})=>{const h=new Headers(i.headers||{});if(h.get('Authorization')===`Bearer ${key}`)h.delete('Authorization');h.set('apikey',key);return fetch(u,{...i,headers:h});}}:undefined});
const q = process.argv[2];
const r = await eval(`(async()=>{ ${q} })()`);
console.log(JSON.stringify(r,null,1).slice(0, 12000));
