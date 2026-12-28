import { readFile, realpath, stat } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { digest } from "./assurance.mjs";
import { schedule } from "./actions.mjs";
import { deriveExperience, learningSummary } from "./experience.mjs";
import { benefitFor, summarizeBenefits } from "./benefit.mjs";
export async function projectSnapshot(root) {
 let state;
 try { state=JSON.parse((await readFile(resolve(root,".workflow/state.json"),"utf8")).replace(/^\uFEFF/,"")); }
 catch(error){if(error.code==="ENOENT")return {name:basename(root),root,status:"uninitialized",history:[],reviews:[],checks:[]};throw error;}
 const legacy=state.version===2;
 if(!legacy&&state.version!=="dynamic-js/1")throw Error("未知工作流状态版本");
 const result=state.branch?null:spawnSync("git",["rev-parse","--abbrev-ref","HEAD"],{cwd:root,encoding:"utf8",windowsHide:true});
 const history=(state.history||[]).map((event,index)=>({...event,index,event:event.event||event.result}));
 const reviews=[];
 const candidates=[...(state.commits||[]).map(c=>c.review),state.review,state.delivery?.review].filter(Boolean);
 if(legacy&&state.lastReviewPath)candidates.push({file:state.lastReviewPath,scope:"legacy"});
 const seen=new Set();
 for(const review of candidates){
  if(!review.file||seen.has(review.file))continue;seen.add(review.file);
  try {
    const text = await safeRead(root, review.file);
    if (review.digest && digest(text) !== review.digest) throw Error("审查文件内容已变化，请核对原始报告");
    const raw = JSON.parse(text);
    if (review.access && JSON.stringify(review.access) !== JSON.stringify(raw.access)) {
      throw Error("读仓记录与原始报告不符");
    }
    const simulated = raw.simulated === true || raw.report?.summary?.startsWith("模拟报告");
    reviews.push({ ...review, ...(simulated ? { simulated } : {}), report: raw.report || raw });
  }
  catch(error){reviews.push({...review,error:error.message});}
 }
 const experience=legacy?null:deriveExperience(state);
 const learning = legacy ? null : learningSummary(state, experience);
 if (learning && state.node === "02-plan" && state.status === "running") {
   try {
     const preview = schedule(root, state, { compare: true, profile: experience });
     learning.comparison = preview.comparison;
     if (preview.status === "blocked") learning.warning = preview.reason;
   } catch (error) {
     // 规格可能正在写入，保留当前事件与经验面板。
     learning.warning = error.message;
   }
 }
 // 已有交付直接展示快照。旧的模拟演练没有评分记录，也要明确显示不计分。
 const assessment = state.assessment ?? (learning?.policies.some(policy => policy.throughput.trial.simulated)
   ? summarizeBenefits(learning.policies.filter(policy => policy.throughput.trial.simulated)
       .map(policy => benefitFor(policy.feature, [], { simulated: policy.throughput.trial.paired * 2 })))
   : undefined);
 const checks=history.filter(event=>event.evidence).map(event=>({...event.evidence,node:event.from,event:event.event}));
 return {name:basename(root),root,legacy,status:state.status,node:state.node,run:state.run,
 branch:state.branch||result?.stdout?.trim()||"未知分支",head:state.head||state.headBeforeCommit||"",
 batch:state.batch,point:state.point||state.commitPoint,mode:state.mode||"feature",
 current:state.current,pending:state.pending,reason:state.reason||history.at(-1)?.note,
 history,reviews,checks,commits:state.commits||[],delivery:state.delivery||{},
 experience,learning,assessment,tracking:!!state.tracking,simulated:reviews.some(review=>review.simulated) || learning?.policies.some(policy=>policy.throughput.trial.simulated),
 updatedAt:(await stat(resolve(root,".workflow/state.json"))).mtime.toISOString()};
}
export async function safeRead(root,path){
 if(typeof path!=="string"||!path.replaceAll("\\","/").startsWith(".workflow/"))throw Error("仅开放工作流证据");
 const folder=await realpath(resolve(root,".workflow"));
 const target=await realpath(resolve(root,path));
 if(!target.startsWith(folder+sep))throw Error("证据路径越界");
 // 成员文件夹可能留有源码副本、补丁和模型原始日志，不属于预览页的检查凭证。
 if (target.slice(folder.length + 1).split(sep)[0].toLowerCase() === "workers") {
   throw Error("成员工作区仅供本地核对");
 }
 const info=await stat(target);if(!info.isFile()||info.size>2_000_000)throw Error("证据不是可读取文本或超过 2MB");
 return readFile(target,"utf8");
}

