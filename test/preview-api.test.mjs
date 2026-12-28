import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { resolve, join, sep } from "node:path";
import { projectSnapshot, safeRead } from "../scripts/preview-api.mjs";
import { initialState, transition } from "../scripts/engine.mjs";
function fixture(t){
 const parent=resolve(".scratch");mkdirSync(parent,{recursive:true});
 const root=mkdtempSync(join(parent,"binding-"));mkdirSync(join(root,".workflow"));
 t.after(()=>{assert.ok(root.startsWith(parent+sep));rmSync(root,{recursive:true,force:true});});
 return root;
}
test("实时状态从磁盘更新，不存在的状态不会伪造演示通过",async t=>{
 const root=fixture(t);
 assert.equal((await projectSnapshot(root)).status,"uninitialized");
 let state=initialState({head:"123456789",branch:"feature"});
 state=transition(state,{type:"init"});
 writeFileSync(join(root,".workflow/state.json"),JSON.stringify(state));
 assert.equal((await projectSnapshot(root)).node,"02-plan");
 state=transition(state,{type:"block",note:"真实数据库不可访问"});
 writeFileSync(join(root,".workflow/state.json"),JSON.stringify(state));
 const current=await projectSnapshot(root);
 assert.equal(current.status,"blocked");
 assert.equal(current.reason,"真实数据库不可访问");
 assert.equal(current.reviews.length,0);
});
test("实际命令与审查报告从证据文件读取，并限制目录访问",async t=>{
 const root=fixture(t);
 const state=initialState({head:"123",branch:"feature"});
 state.history=[{from:"06-batch-qa",to:"07-consolidate",event:"verified",evidence:{check:"batch",exit:0,log:".workflow/check.log",durationMs:81},at:new Date().toISOString()}];
 state.review={file:".workflow/review.json",scope:"point"};
 writeFileSync(join(root,".workflow/check.log"),"actual output");
 writeFileSync(join(root,".workflow/review.json"),JSON.stringify({report:{summary:"actual review",findings:[]}}));
 writeFileSync(join(root,".workflow/state.json"),JSON.stringify(state));
 const result=await projectSnapshot(root);
 assert.equal(result.checks[0].durationMs,81);
 assert.equal(result.reviews[0].report.summary,"actual review");
 assert.equal(await safeRead(root,".workflow/check.log"),"actual output");
 await assert.rejects(safeRead(root,"package.json"),/仅开放/);
 await assert.rejects(safeRead(root,".workflow/../../package.json"));
});
test("成员代码、原始日志和合并补丁不会经预览接口暴露", async t => {
  const root = fixture(t);
  const dir = join(root, ".workflow/workers/run-1");
  mkdirSync(join(dir, "task-1"), { recursive: true });
  for (const path of ["task-1/code.mjs", "task-1.log", "merged.patch"]) {
    writeFileSync(join(dir, path), "local only");
    await assert.rejects(safeRead(root, ".workflow/workers/run-1/" + path), /仅供本地/);
  }
});

test("v2 状态转换保留断点和阻塞原因，不改写旧版文件",async t=>{
 const root=fixture(t);
 const raw=JSON.stringify({version:2,node:"04-review",status:"blocked",commitPoint:10,batch:12,history:[{from:"04-review",to:"blocked",result:"blocked",note:"CLI timeout"}]});
 writeFileSync(join(root,".workflow/state.json"),raw);
 const result=await projectSnapshot(root);
 assert.equal(result.legacy,true);
 assert.equal(result.point,10);
 assert.equal(result.reason,"CLI timeout");
 assert.equal(result.history[0].event,"blocked");
});

