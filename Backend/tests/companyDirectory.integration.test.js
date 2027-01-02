const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const express = require("express");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Lead = require("../models/Lead");
const Mandate = require("../models/Mandate");
const Proposal = require("../models/CompanyProposal");
const models = require("../models/BDMonitoring");
const Task = require("../models/Task");
const enabled = Boolean(process.env.MONITORING_TEST_URI);
const database = "crm_directory_test_" + crypto.randomBytes(8).toString("hex");
let server, base, bd, outsider, lead, manager;
const requestId = () => crypto.randomUUID();
async function api(user, path, method = "GET", payload) {
  const token = user
    ? jwt.sign(
        { user: { id: String(user._id), role: user.role } },
        process.env.JWT_SECRET,
      )
    : "";
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", "x-auth-token": token },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  return { status: response.status, data: await response.json() };
}
before(
  async () => {
    if (!enabled) return;
    process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
    await mongoose.connect(process.env.MONITORING_TEST_URI, {
      dbName: database,
    });
    await Promise.all(
      [User, Lead, Mandate, Proposal, Task, ...Object.values(models)].map(
        (model) => model.init(),
      ),
    );
    manager = await User.create({
      name: "Company reviewer",
      email: "manager@company-test.invalid",
      password: "test-only",
      role: "Manager",
    });
    [bd, outsider] = await User.create([
      {
        name: "Company BD",
        email: "bd@company-test.invalid",
        password: "test-only",
        role: "BD Executive",
      },
      {
        name: "Outsider",
        email: "outsider@company-test.invalid",
        password: "test-only",
        role: "BD Executive",
      },
    ]);
    bd.reporter = manager._id;
    await bd.save();
    lead = await Lead.create({
      company_name: "Company workspace fixture",
      assignedBy: bd._id,
      points_of_contact: [
        { name: "HR contact", phone: "55501" },
        { name: "Founder", phone: "55502" },
      ],
      industry_name: "Retail",
    });
    const app = express();
    app.use(express.json());
    app.use("/api/bd-workspace", require("../routes/bdWorkspaceRoutes"));
    app.use("/api/tasks", require("../routes/taskRoutes"));
    app.use("/api/leads", require("../routes/leadRoutes"));
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.on("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  },
  { timeout: 60000 },
);
after(async () => {
  if (!enabled) return;
  if (server) await new Promise((resolve) => server.close(resolve));
  if (
    mongoose.connection.name === database &&
    database.startsWith("crm_directory_test_")
  )
    await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
test(
  "company directory scopes rows, filters summaries, paginates and exports real records",
  { skip: !enabled, timeout: 120000 },
  async () => {
    const Call = require("../models/CallActivity"),
      Activity = require("../models/LeadActivity");
    await Lead.updateOne(
      { _id: lead._id },
      {
        $set: {
          stage: "Contacted",
          companyProfile: { headquarters: "Mumbai", priority: "High" },
          "points_of_contact.1.approvalStatus": "pending",
        },
      },
    );
    const foreign = await Lead.create({
      company_name: "Foreign directory fixture",
      assignedBy: outsider._id,
      companyProfile: { headquarters: "Delhi" },
      industry_name: "Finance",
    });
    await Mandate.create({
      leadId: lead._id,
      ownerId: bd._id,
      createdBy: bd._id,
      title: "Retail hiring",
      positions: 6,
      filled: 2,
      status: "Sourcing",
    });
    await Task.create([
      {
        lead_id: lead._id,
        user_id: bd._id,
        createdBy: bd._id,
        title: "Contact HR",
        due_date: new Date(Date.now() - 3600000),
      },
      {
        lead_id: foreign._id,
        user_id: outsider._id,
        createdBy: outsider._id,
        title: "Foreign follow-up",
        due_date: new Date(Date.now() - 3600000),
      },
    ]);
    await Activity.create({
      leadId: lead._id,
      type: "Stage Changed",
      description: "Contacted fixture",
      metadata: { from: "New", to: "Contacted" },
      timestamp: new Date(Date.now() - 3 * 86400000),
    });
    await Call.create({
      leadId: lead._id,
      userId: bd._id,
      pocId: String(lead.points_of_contact[0]._id),
      phone: "55501",
      stage: "Connected",
    });
    const path = "/bd-workspace/companies";
    assert.equal((await api(null, path)).status, 401);
    const result = await api(bd, path);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.total, 1);
    assert.equal(result.data.items[0].name, lead.company_name);
    assert.equal(result.data.items[0].openPositions, 4);
    assert.equal(result.data.items[0].contactCount, 1);
    assert.equal(result.data.counts.hiring, 1);
    assert.equal(result.data.counts.overdue, 1);
    assert.equal(result.data.counts.stalled, 1);
    assert.equal(
      result.data.items.some((row) => row._id === String(foreign._id)),
      false,
    );
    assert.equal((await api(bd, path + "?search=Founder")).data.total, 0);
    assert.equal((await api(bd, path + "?search=HR%20contact")).data.total, 1);
    assert.equal((await api(bd, path + "?industry=Finance")).data.total, 0);
    assert.equal(
      (
        await api(
          bd,
          path +
            "?location=Mumbai&hiring=active&priority=High&followup=overdue",
        )
      ).data.total,
      1,
    );
    assert.equal(
      (await api(bd, path + "?assignedBy=" + outsider._id)).status,
      403,
    );
    assert.equal((await api(manager, path)).data.total, 1);
    assert.equal((await api(bd, path + "?tab=proposal")).data.total, 0);
    assert.equal((await api(bd, path + "?sort=invalid")).status, 400);
    const inactive = await User.create({
      name: "Inactive directory executive",
      email: "inactive@directory-test.invalid",
      password: "test-only",
      role: "BD Executive",
      status: "Inactive",
      reporter: manager._id,
    });
    const previous = await Lead.create({ company_name: "Former owner fixture", assignedBy: inactive._id });
    const historical = await api(manager, path + "?assignedBy=" + inactive._id);
    assert.deepEqual(historical.data.items.map(row => row._id), [String(previous._id)]);
    assert.ok(historical.data.assignees.some(u => u._id === String(inactive._id) && u.status === "Inactive"));
    assert.deepEqual((await api(manager, path + "/assignees")).data, historical.data.assignees);
    assert.ok(!historical.data.employees.some(u => u._id === String(inactive._id)));
    assert.equal((await api(bd, path + "?assignedBy=" + inactive._id)).status, 403);
    await Lead.deleteOne({ _id: previous._id });
    assert.equal(
      (
        await api(manager, "/leads/bulk/update", "PATCH", {
          ids: [String(lead._id)],
          updates: { assignedBy: String(inactive._id) },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await api(manager, "/leads/bulk/update", "PATCH", {
          ids: [String(lead._id)],
          updates: { assignedBy: String(outsider._id) },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await api(manager, "/leads/bulk/update", "PATCH", {
          ids: [String(lead._id), String(foreign._id)],
          updates: { "companyProfile.priority": "Low" },
        })
      ).status,
      200,
    );
    assert.equal(
      (await Lead.findById(lead._id)).companyProfile.priority,
      "Low",
    );
    assert.notEqual(
      (await Lead.findById(foreign._id)).companyProfile.priority,
      "Low",
    );
    assert.equal(
      (
        await api(manager, "/leads/bulk/update", "PATCH", {
          ids: [String(lead._id)],
          updates: { stage: "Negotiation" },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await Activity.findOne({
          leadId: lead._id,
          "metadata.to": "Negotiation",
        })
      ).type,
      "Stage Changed",
    );
    const exported = await api(bd, path + "?export=true");
    assert.equal(exported.data.exportRows.length, 1);
    assert.equal(exported.data.exportRows[0].Company, lead.company_name);
    const admin = await User.create({
      name: "Directory admin",
      email: "admin@directory-test.invalid",
      password: "test-only",
      role: "Admin",
    });
    assert.equal((await api(admin, path)).data.total, 2);
    await Lead.insertMany(
      Array.from({ length: 11 }, (_, index) => ({
        company_name: "Paged directory " + index,
        assignedBy: bd._id,
      })),
    );
    const page = await api(bd, path + "?limit=10&page=2");
    assert.equal(page.data.page, 2);
    assert.equal(page.data.items.length, 2);
    assert.equal(page.data.total, 12);
    assert.equal(page.data.counts.total, 12);
  },
);
test(
  "company directory sorts recorded activity, follow-ups and exports",
  { skip: !enabled, timeout: 60000 },
  async () => {
    const Activity = require("../models/LeadActivity"),
      Call = require("../models/CallActivity");
    const now = Date.now(),
      names = ["Sort fixture Alpha", "Sort fixture Beta", "Sort fixture Zulu"];
    const rows = await Lead.create(
      names.map((name, index) => ({
        company_name: name,
        assignedBy: bd._id,
        createdAt: new Date(now - (index + 1) * 86400000),
        companyProfile: { priority: ["Low", "Normal", "High"][index] },
        points_of_contact: [{ name: "Sorting contact", phone: "55501" }],
      })),
    );
    await Call.create({
      leadId: rows[0]._id,
      userId: bd._id,
      pocId: String(rows[0].points_of_contact[0]._id),
      phone: "55501",
      stage: "Connected",
      timestamp: new Date(now - 3600000),
    });
    await Activity.create({
      leadId: rows[2]._id,
      type: "Remark Added",
      description: "Latest company remark",
      timestamp: new Date(now - 1000),
    });
    await models.Event.create({
      leadId: rows[1]._id,
      ownerId: bd._id,
      actorId: bd._id,
      requestId: requestId(),
      kind: "company-note",
      day: new Date().toISOString().slice(0, 10),
      data: { text: "Company note" },
      createdAt: new Date(now - 2000),
    });
    await models.Event.create({
      leadId: rows[0]._id,
      ownerId: outsider._id,
      actorId: outsider._id,
      requestId: requestId(),
      kind: "activity",
      day: new Date().toISOString().slice(0, 10),
      data: { text: "Other owner outreach" },
      createdAt: new Date(now + 1000),
    });
    const sorted = await api(
      bd,
      "/bd-workspace/companies?search=Sort%20fixture&sort=activityDesc",
    );
    assert.equal(sorted.status, 200);
    assert.deepEqual(
      sorted.data.items.map((row) => row.name),
      [names[2], names[1], names[0]],
    );
    assert.equal(
      new Date(sorted.data.items[0].lastActivity).getTime(),
      now - 1000,
    );
    for (const [sort, expected] of [
      ["nameAsc", names],
      ["nameDesc", [...names].reverse()],
      ["createdDesc", names],
      ["priority", [...names].reverse()],
    ]) {
      const response = await api(
        bd,
        "/bd-workspace/companies?search=Sort%20fixture&sort=" + sort,
      );
      assert.deepEqual(
        response.data.items.map((row) => row.name),
        expected,
        sort,
      );
    }
    await Task.create([
      {
        lead_id: rows[0]._id,
        user_id: bd._id,
        title: "Later follow-up",
        due_date: new Date(now + 600000),
      },
      {
        lead_id: rows[1]._id,
        user_id: bd._id,
        title: "Earlier follow-up",
        due_date: new Date(now + 300000),
      },
    ]);
    const followups = await api(
      bd,
      "/bd-workspace/companies?search=Sort%20fixture&sort=followupAsc",
    );
    assert.deepEqual(
      followups.data.items.map((row) => row.name),
      [names[1], names[0], names[2]],
    );
    const exported = await api(
      bd,
      "/bd-workspace/companies?search=Sort%20fixture&sort=activityDesc&export=true",
    );
    assert.deepEqual(
      exported.data.exportRows.map((row) => row.Company),
      [names[2], names[1], names[0]],
    );
  },
);
test("reported hiring updates directory, filters and company totals without counting mandates twice", {skip: !enabled, timeout:120000}, async () => {
  const account = await Lead.create({company_name:"Hiring fixture", assignedBy:bd._id});
  const path = "/bd-workspace/company/" + account._id;
  const save = (hiringReport, actor = bd) => api(actor, path + "/details", "POST", {requestId:requestId(), hiringReport});
  const list = async filter => (await api(bd, "/bd-workspace/companies?search=Hiring%20fixture" + filter)).data;
  const report = {status:"active", role:"Designer", vacancies:7, location:"Delhi", source:"HR call", verifiedAt:"2025-03-10"};
  assert.equal((await save(report, outsider)).status,404);
  assert.equal((await save({...report, vacancies:0})).status,400);
  assert.equal((await save({...report, verifiedAt:"2999-01-01"})).status,400);
  assert.equal((await save({...report, source:"  "})).status,400);
  assert.equal((await save(report)).status,200);
  const active = await list("&hiring=active");
  assert.equal(active.counts.hiring,1);
  assert.equal(active.counts.openPositions,7);
  assert.equal(active.items[0].hiringReport.role,"Designer");
  assert.equal((await api(bd,path)).data.stats.openPositions,7);
  const mandate = await Mandate.create({leadId:account._id,ownerId:bd._id,createdBy:bd._id,title:"Confirmed",positions:4,filled:1,status:"Open"});
  assert.equal((await list("&tab=hiring")).counts.openPositions,3);
  assert.equal((await save({status:"hold"})).status,200);
  assert.equal((await list("")).counts.hiring,1);
  await Mandate.updateOne({_id:mandate._id},{status:"Paused"});
  for (const status of ["hold","planned","none","unknown"]) {
    assert.equal((await save({status})).status,200);
    const result = await list("&hiring="+status);
    assert.equal(result.items[0].hiring,status);
    assert.equal(result.counts.hiring,0);
    assert.equal(result.items[0].hiringReport.role,undefined);
  }
});

test("productivity tools isolate views, company tags, contacts and calendar updates",{skip:!enabled},async()=>{
 const path="/bd-workspace/";
 const record=await Lead.create({company_name:"Productivity test",assignedBy:bd._id,points_of_contact:[{name:"Productivity contact"}]});
 const tags=path+"tags/"+record.id;
 assert.equal((await api(outsider,tags,"PATCH",{tag:"private"})).status,404);
 for(const pocId of [undefined,record.points_of_contact[0].id]){
 const result=await api(bd,tags,"PATCH",{tag:" FlaggedTest ",pocId});
 assert.deepEqual(result.data.tags,["flaggedtest"]);
 }
 const search=path+"search?q=flaggedtest";
 assert.deepEqual((await api(manager,search)).data.map(r=>r.group),["Companies","Contacts"]);
 assert.deepEqual((await api(outsider,search)).data,[]);
 assert.equal((await api(bd,path+"companies?tag=flaggedtest")).data.items.length,1);
 const view=path+"views/companies";
 const saved=await api(bd,view,"PUT",{revision:0,items:[{name:"My view",settings:{tag:"flaggedtest"},default:true}]});
 assert.equal(saved.data.revision,1);
 assert.equal((await api(manager,view)).data.items.length,0);
 const task=await Task.create({lead_id:record._id,user_id:bd._id,title:"Call",due_date:"2099-01-01T12:00:00Z"});
 const cal=path+"calendar?from=2099-01-01&to=2099-01-02";
 assert.equal((await api(bd,cal)).data[0].id,task.id);
 assert.deepEqual((await api(outsider,cal)).data,[]);
 const move=user=>api(user,path+"calendar/"+task.id,"PATCH",{kind:"task",previous:task.due_date,date:"2099-01-03T08:00:00Z"});
 assert.equal((await move(outsider)).status,409);
 assert.equal((await move(bd)).status,200);
 assert.equal((await move(bd)).status,409);
 assert.deepEqual((await api(bd,cal)).data,[]);
});

test("BD stage automation respects scope, dates, existing work and escalation deduplication",{skip:!enabled},async()=>{
 const automation=require("../services/bdAutomation");
 const Activity=require("../models/LeadActivity");
 const rules=require("../services/bdMonitoringRules");
 const admin=await User.create({name:"Automation owner",email:"auto@crm.invalid",password:"test-only",role:"Admin"});
 const endpoint="/bd-workspace/automation";
 const config=(await api(admin,endpoint)).data;
 assert.equal(config.enabled,false);
 config.enabled=true;
 assert.equal((await api(bd,endpoint,"PUT",config)).status,403);
 assert.equal((await api(admin,endpoint,"PUT",config)).status,200);
 const now=new Date(Date.now()+5000);
 const [account,manual]=await Lead.create(["Stage automation","Existing call"].map(company_name=>({company_name,assignedBy:bd._id,stage:"Proposal Sent"})));
 const change=(lead,to,timestamp)=>Activity.create({leadId:lead._id,type:"Stage Changed",metadata:{to},description:to,timestamp});
 await Task.create({user_id:bd._id,lead_id:manual._id,type:"Call",title:"Agreed time",due_date:new Date(+now+30*rules.DAY)});
 for(const l of [account,manual])await change(l,"Proposal Sent",now);
 await automation.runAutomation(new Date(+now+1000));
 await automation.runAutomation(new Date(+now+2000));
 assert.equal(await Task.countDocuments({lead_id:manual._id}),1);
 const tasks=await Task.find({lead_id:account._id});
 assert.equal(tasks.length,1);
 const calendar=await require("../services/bdMonitoringService").settings();
 assert.equal(+tasks[0].due_date,+rules.nextBusinessDay(rules.nextBusinessDay(now,calendar),calendar));
 const tomorrow=new Date(+tasks[0].due_date+25*3600000);
 await automation.runAutomation(tomorrow);
 await automation.runAutomation(tomorrow);
 assert.equal(await models.Notification.countDocuments({recipientId:manager._id,leadId:account._id,severity:"urgent"}),1);
 assert.equal(await models.Notification.countDocuments({recipientId:bd._id,leadId:account._id}),1);
 await Lead.updateOne({_id:account._id},{$set:{stage:"Lost"}});
 await automation.runAutomation(new Date(+tomorrow+1000));
 assert.equal((await Task.findById(tasks[0]._id)).monitoringDisposition,"Superseded");
 const due=await Task.create({user_id:bd._id,lead_id:manual._id,title:"Queue test",due_date:new Date(Date.now()-3600000)});
 const queue="/bd-workspace/calendar?from=2026-01-01&to=2026-01-02&queue=1";
 assert.ok((await api(bd,queue)).data.some(t=>t.id===due.id));
 assert.ok(!(await api(outsider,queue)).data.some(t=>t.id===due.id));
});

test("BI distinguishes current pipeline from historical results and enforces team access",{skip:!enabled},async()=>{
 const rules=require("../services/bdMonitoringRules")
 const Call=require("../models/CallActivity")
 const Activity=require("../models/LeadActivity")
 const today=rules.dayKey(),start=rules.dayStart(today),prior=new Date(+start-1)
 const industry_name="BI sample"
 const [a,b,c]=await Lead.create([bd,bd,outsider].map((u,i)=>({
  company_name:"BI "+i,lead_source:"Referral",industry_name,assignedBy:u._id,stage:i===0?"Proposal Sent":"Contacted",
  bdPlanning:{expectedOnboardingAt:new Date(+start+7*rules.DAY),probability:i===0?75:undefined}
 })))
 await Activity.create({leadId:a._id,type:"Stage Changed",metadata:{to:"Proposal Sent"},description:"Test"})
 await Call.create([start,prior].map(timestamp=>({timestamp,userId:bd._id,leadId:a._id,pocId:"test",phone:"555",stage:"Connected"})))
 await models.BusinessEvent.create([a,c].map((l,i)=>({leadId:l._id,ownerId:i?outsider._id:bd._id,actorId:bd._id,kind:"proposal",reference:"BI-"+i,evidence:"Fixture",sentAt:start,status:"Awaiting feedback"})))
 const path="/bd-workspace/intelligence?industry=BI%20sample&period=custom&from="+today+"&to="+today
 const response=await api(manager,path)
 assert.equal(response.status,200)
 const d=response.data
 assert.equal(d.current.calls,1)
 assert.equal(d.previous.calls,1)
 assert.equal(d.trend[0].connected,1)
 assert.equal(d.current.proposals,1)
 assert.equal(d.ranking[0].id,bd.id)
 assert.equal(d.sources[0].accounts,2)
 assert.equal(d.funnel["Proposal Sent"],1)
 assert.equal(d.pipeline.find(r=>r.id===b.id).age,null)
 assert.equal(d.forecast.find(r=>r.id===a.id).probability,75)
 assert.equal(d.forecast.find(r=>r.id===b.id).probability,null)
 assert.ok(!JSON.stringify(d).includes(c.id))
 assert.equal((await api(manager,path+"&owner="+outsider.id)).status,403)
 assert.equal((await api(bd,path+"&source=Unrelated")).data.current.calls,0)
 const old=await api(bd,path.replaceAll(today,rules.dayKey(prior)))
 assert.equal(old.data.cohort.length,0)
 assert.equal(old.data.pipeline.length,2)
 assert.equal(old.data.current.proposals,0)
});

test("management protects team data, transfers monitored work and audits reviews",{skip:!enabled},async()=>{
 const root="/bd-workspace/management"
 const user=await User.create({name:"Available executive",role:"BD Executive",reporter:manager._id,email:"available@test.invalid",password:"test-only"})
 const lead=await Lead.create({company_name:"Management test",assignedBy:bd._id,points_of_contact:[{name:"Contact"},{name:"Review me",approvalStatus:"pending"}]})
 const s=await models.ContactState.create({leadId:lead._id,pocId:lead.points_of_contact[0]._id,ownerId:bd._id})
 const task=await Task.create({user_id:bd._id,lead_id:lead._id,poc_id:s.pocId,title:"Follow-up",monitoringKey:"bd:"+s.id,due_date:new Date()})
 assert.equal((await api(bd,root)).status,403)
 const {data}=await api(manager,root)
 assert.ok(data.approvals.some(r=>r.name==="Review me"))
 assert.ok(!data.roster.some(u=>u.id===outsider.id))
 assert.ok(data.contacts.some(c=>c.id===s.id))
 const move=(revision)=>api(manager,"/bd-workspace/manager/action","POST",{kind:"reassign",stateIds:[s.id],expectedOwner:bd.id,revisions:{[s.id]:revision},ownerId:user.id,reason:"Test transfer",requestId:requestId()})
 assert.equal((await move(3)).status,409)
 assert.equal((await move(0)).status,200)
 assert.equal(String((await Task.findById(task._id)).user_id),user.id)
 const post=body=>api(manager,root+"/coaching","POST",{goal:"Improve follow-up",notes:"Agree daily plan",due:data.today,requestId:requestId(),...body})
 assert.equal((await post({ownerId:outsider.id})).status,403)
 const saved=await post({ownerId:bd.id})
 assert.equal(saved.status,200)
 const close={reviewId:saved.data.id,outcome:"Completed"}
 assert.equal((await post(close)).status,200)
 assert.equal((await post(close)).status,409)
 assert.equal((await api(manager,root+"/audit?kind=coaching-")).data.total,2)
 assert.equal((await api(bd,root+"/audit")).status,403)
});

test("industry choices match either exact label and preserve partial typing", {skip:!enabled}, async()=>{
 const labels=["Solar","Solar Equipment","Retail, Apparel"];
 await Lead.create(labels.map((industry_name,i)=>({company_name:"Industry fixture "+i,industry_name,assignedBy:bd._id})));
 const path="/bd-workspace/companies?search=Industry%20fixture";
 const selected=path+"&industryExact=solar&industryExact=Retail%2C%20Apparel";
 const result=await api(bd,selected);
 assert.deepEqual(result.data.items.map(r=>r.industry).sort(),["Retail, Apparel","Solar"]);
 assert.equal((await api(bd,path+"&industry=sol")).data.total,2);
 assert.equal((await api(bd,selected+"&stage=Lost")).data.total,0);
 assert.equal((await api(outsider,selected)).data.total,0);
});

test("first-page preview and workspace reuse preserve access boundaries", {skip:!enabled},async()=>{
 const path="/bd-workspace/companies";
 const names=await api(bd,path+"/names?search=industry%20fixture");
 assert.equal(names.status,200);
 assert.ok(names.data.length > 0 && names.data.length <= 6);
 const name=encodeURIComponent(names.data[0].name);
 assert.deepEqual((await api(outsider,path+"/names?search="+name)).data,[]);
 assert.deepEqual((await api(bd,path+"/names?search=.%2A")).data,[]);
 const cold=await api(bd,path+"?search="+name);
 assert.ok(cold.data.items.some(row=>row._id===names.data[0]._id));
 assert.ok(cold.data.scopeTotal>cold.data.total);
 const options=await api(bd,path+"/industries");
 assert.equal(options.status,200);
 assert.ok(options.data.includes("Solar"));
 assert.ok(!(await api(outsider,path+"/industries")).data.includes("Solar"));
 const preview=await api(bd,path+"/first-page");
 assert.equal(preview.status,200);
 assert.equal(preview.data.length,10);
 assert.ok(preview.data.every(row=>!("_search" in row)));
 const url=path+"?workspace=directory-preview-test";
 const first=await api(bd,url);
 const other=await api(outsider,url);
 assert.ok(!other.data.items.some(row=>first.data.items.some(item=>item._id===row._id)));
 const owners=await api(bd,path+"/assignees");
 assert.deepEqual(owners.data,first.data.assignees);
 const combined=await api(bd,url+"&industryExact=Solar&search=Industry%20fixture&contacts=none&stage=New");
 assert.equal(combined.data.generatedAt,first.data.generatedAt);
 assert.equal(combined.data.total,1);
 assert.equal((await api(bd,url+"&search=.%2A")).data.total,0);
 const filtered=await api(bd,url+"&industryExact=Solar");
 assert.equal(filtered.data.generatedAt,first.data.generatedAt);
 assert.ok(filtered.data.items.every(row=>row.industry==="Solar"));
 const fresh=await api(bd,url+"-new");
 assert.notEqual(fresh.data.generatedAt,first.data.generatedAt);
});
