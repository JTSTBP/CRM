const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const Module=require('node:module');const ts=require('typescript');
const filename=require('node:path').resolve(__dirname,'../src/pages/Login/loginRequest.ts');const compiled=new Module(filename,module);compiled._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);const {requestLogin}=compiled.exports;
const credentials={email:'fixture@example.invalid',password:'fixture',loginType:'admin'};
test('login request handles success, HTTP failures, invalid responses, network failure and timeout',async()=>{
 const original=global.fetch;try{
 global.fetch=async()=>new Response(JSON.stringify({token:'fixture-token',user:{role:'Admin'}}));assert.equal((await requestLogin('http://fixture.invalid',credentials)).user.role,'Admin');
 global.fetch=async()=>new Response(JSON.stringify({message:'Invalid credentials'}),{status:401});await assert.rejects(requestLogin('http://fixture.invalid',credentials),/Invalid credentials/);
 global.fetch=async()=>new Response('<html>Unavailable</html>',{status:502});await assert.rejects(requestLogin('http://fixture.invalid',credentials),/unavailable \(502\)/);
 global.fetch=async()=>new Response('challenge',{status:429});await assert.rejects(requestLogin('http://fixture.invalid',credentials),/Too many requests/);
 global.fetch=async()=>new Response('{}');await assert.rejects(requestLogin('http://fixture.invalid',credentials),/invalid response/);
 global.fetch=async()=>{throw new TypeError('Failed to fetch')};await assert.rejects(requestLogin('http://fixture.invalid',credentials),/Unable to reach/);
 global.fetch=(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));await assert.rejects(requestLogin('http://fixture.invalid',credentials,10),/taking too long/);
 }finally{global.fetch=original}
});
