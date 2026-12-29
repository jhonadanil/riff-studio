const fs=require("fs"),assert=require("node:assert/strict");
const ts=require(process.cwd()+"/node_modules/typescript");
const code=ts.transpileModule(fs.readFileSync("src/video/sony.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
let events,starts=0,stops=0,phase="idle",clips=[{id:"old",bufferId:"old"}],reference=0,signals=[];
const state={clips,updateClip:(id,v)=>Object.assign(clips.find(c=>c.id===id),v)};
const sony={};
const mock={
 "@/audio/recorder":{useRecorder:{getState:()=>({phase})},startRecording:async()=>{starts++;phase="recording"},stopRecording:async()=>{stops++;phase="idle";const newClips=[1,2].map(n=>({id:"track"+n,bufferId:"buffer"+n}));clips.push(...newClips);sony.sonyClips(newClips)}},
 "@/audio/nativeTakes":{takes:{startTime:2}},
 tone:{getContext:()=>({currentTime:1})},
 "@/audio/engine":{getSource:()=>({ext:"wav",bytes:new Uint8Array(4)})},
 "@tauri-apps/api/core":{Channel:class {},invoke:async(cmd,p)=>{if(cmd==="sony_open")events=p.events;else signals.push(p.signal)}},
 "@tauri-apps/plugin-fs":{writeFile:async()=>{reference++}},
 zustand:{create:fn=>{let s=fn();return {getState:()=>s,setState:v=>Object.assign(s,v)}}},
 sonner:{toast:{error:()=>{},success:()=>{},info:()=>{}}},
 "@/store/project":{useProject:{getState:()=>state}},
 "./camera":{useCamera:{getState:()=>({rotate:90}),setState:()=>{}}},
 "./videoStore":{addDiskVideo:()=>"sony1"},
 "./takePlayback":{useTakeVideo:{setState:()=>{}}}
};
new Function("require","exports",code)(key=>mock[key],sony);
async function send(kind,value){events.onmessage(JSON.stringify({kind,value}));await new Promise(r=>setImmediate(r))}
(async()=>{
 await sony.connectSony();await send("ready");await send("frame","abc");assert(sony.useSony.getState().frame.endsWith("abc"));
 sony.toggleSonyPreview();await send("frame","ignored");assert.equal(sony.useSony.getState().frame,undefined);
 assert.equal(signals.shift(),"hide");sony.toggleSonyPreview();assert.equal(signals.shift(),"show");
 await send("frame","fresh");assert(sony.useSony.getState().frame.endsWith("fresh"));
 sony.toggleSonyPreview();assert.equal(signals.shift(),"hide");
 await send("start");await send("stop");await send("usb","ref.wav");
 assert.equal(starts,1);assert.equal(stops,1);assert.equal(reference,1);assert.equal(signals[0],"reference");
 await send("retry","ambiguous");sony.retrySony();assert.equal(signals[1],"retry");
 await send("progress",100);await send("result",{path:"file.mp4",offset:0.35});await send("exit");
 assert.equal(sony.useSony.getState().phase,"done");assert(!clips[0].video);
 for (const clip of clips.slice(1))assert.deepEqual(clip.video,{id:"sony1",offset:0.35,rotate:90});
 await sony.connectSony();phase="recording";await send("start");assert.equal(stops,1);assert.equal(starts,1);
 console.log("OK preview, REC, STOP, reference, retry, sync, 2 tracks, preserve old clips and independent recording");
})().catch(err=>{console.error(err);process.exitCode=1});
