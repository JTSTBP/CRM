const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const User = require("../models/User");
const readiness = require("../services/readiness");

test("health returns only readiness, even when the database fails", async () => {
  const res = { set(){}, status(code){this.code=code;return this;}, json(body){this.body=body;} };
  for (const ready of [true,false]) {
    await readiness({readyState:1,db:{command:async()=>{if(!ready)throw Error("private");}}})({},res);
    assert.equal(res.code,ready?200:503);
    assert.deepEqual(res.body,{ready});
  }
});

test("credentials stay server-side and login uses the email index", {skip:!process.env.MONITORING_TEST_URI,timeout:60000}, async t => {
  const dbName = "crm_rel_test_" + crypto.randomBytes(10).toString("hex");
  process.env.JWT_SECRET = crypto.randomUUID();
  await mongoose.connect(process.env.MONITORING_TEST_URI,{dbName,serverSelectionTimeoutMS:8000});
  t.after(async()=>{
    try { if(mongoose.connection.name===dbName && dbName.startsWith("crm_rel_test_"))
      await mongoose.connection.dropDatabase();
    } finally { await mongoose.disconnect(); }
  });
  assert.equal(mongoose.connection.name,dbName);
  await User.init();
  const email="test+admin@example.invalid";
  const user=await User.create({name:"Fixture",email,role:"Admin",password:"fixture",appPassword:"smtp-fixture"});
  const normal=await User.findById(user.id).lean();
  assert.equal(normal.appPassword,undefined);
  assert.equal(normal.password,undefined);
  assert.equal(JSON.parse(JSON.stringify(user)).appPassword,undefined);
  const mail=await User.findById(user.id).select("email name +appPassword").lean();
  assert.equal(mail.appPassword,"smtp-fixture");
  assert.equal(mail.password,undefined);
  const plan=await User.findOne({email}).explain("executionStats");
  assert.ok(JSON.stringify(plan.queryPlanner.winningPlan).includes("email_1"));
  const app=express();
  app.use(express.json(),require("../routes/authRoutes"));
  app.get("/healthz",readiness(mongoose.connection));
  const server=app.listen(0,"127.0.0.1");
  t.after(()=>{server.close();server.closeAllConnections();});
  await new Promise(resolve=>server.once("listening",resolve));
  const base="http://127.0.0.1:"+server.address().port;
  assert.equal((await fetch(base+"/healthz")).status,200);
  assert.equal((await fetch(base+"/bd-executives")).status,401);
  const response=await fetch(base+"/login",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({email:email.toUpperCase(),password:"fixture",loginType:"admin"})});
  assert.equal(response.status,200);
  const login=await response.json();
  assert.ok(login.token);
  assert.equal(login.user.appPassword,undefined);
  const headers={"x-auth-token":login.token,"content-type":"application/json"};
  for(const result of [await fetch(base+"/users",{headers}),await fetch(base+"/profile",{headers,method:"PUT",body:JSON.stringify({name:"Fixture"})})]){
    assert.equal(result.status,200);
    assert.doesNotMatch(await result.text(),/appPassword|smtp-fixture|"password"/);
  }
});
