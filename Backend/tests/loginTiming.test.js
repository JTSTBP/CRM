const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const User = require("../models/User");
const Attendance = require("../models/Attendance");
const auth = require("../routes/authRoutes");

test("agent login returns while historical attendance cleanup is pending", async t => {
  process.env.JWT_SECRET = require("node:crypto").randomUUID();
  let lookup;
  const user = {id:"fixture", password:"hash", appPassword:"private", name:"Fixture", role:"BD Executive", status:"Active",
    comparePassword:async () => true, save:async () => {}};
  t.mock.method(User,"findOne", async filter => { lookup = filter.email; return user; });
  const today = {sessions:[{isActive:true}], isModified:()=>false};
  t.mock.method(Attendance,"findOne",async () => today);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const history = t.mock.method(Attendance,"find",() => pending);
  const app = express();
  app.use(express.json(), auth);
  const server = app.listen(0,"127.0.0.1");
  await new Promise(resolve => server.once("listening",resolve));
  t.after(() => { release([]); server.close(); server.closeAllConnections(); });
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/login", {
    method:"POST", headers:{"content-type":"application/json"},
    body:JSON.stringify({loginType:"agent", email:" A.B+team@example.invalid ", password:"fixture"}),
    signal:AbortSignal.timeout(3000),
  });
  assert.equal(response.status,200);
  const login = await response.json();
  assert.ok(login.token);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal("appPassword" in login.user, false);
  assert.equal("password" in login.user, false);
  assert.equal(lookup, "a.b+team@example.invalid");
  assert.equal(history.mock.callCount(),1);
  const session = {loginTime:"10:00:00",isActive:true};
  let saved = false;
  release([{sessions:[session], save:async () => { saved = true; }}]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.logoutTime,"18:30:00");
  assert.equal(saved,true);
});
