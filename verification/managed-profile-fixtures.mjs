import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,realpathSync} from 'node:fs';
import {join,dirname,delimiter} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const hash=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const node=realpathSync(process.execPath);
const tool=(path,args)=>{path=realpathSync(path);const version=execFileSync(path,args,{encoding:'utf8',timeout:30000,maxBuffer:262144,env:{...process.env,BEND_NO_TELEMETRY:'1'}}).trim();return {path,identity:{name:args.includes('version')?'Bend':path.split('/').at(-1),version,digest:hash(readFileSync(path))}};};
const staged="const f=require('node:fs');f.mkdirSync('generated/transient');for(let i=0;i<3;i++)f.writeFileSync('generated/transient/'+i+'.bin','Actual tool result '+i);f.writeFileSync('generated/keeper.txt','useful next input');";
const child="const e=require('node:child_process').execFileSync;";

/** Explicit tool selections in an owned test, not automatic command inference.
 * These qualify the declared profile/foreground boundary. They do not claim
 * ambient Gradle hooks, a live game/browser, or remote provider finality. */
export function managedProfileFixtures(selection){
 assert.ok(selection&&Array.isArray(selection.profiles)&&selection.profiles.length<=6);
 assert.equal(new Set(selection.profiles).size,selection.profiles.length);
 return selection.profiles.map(profile=>({profile,journey:async({project,root,installed})=>{
  let argv,details,tools,limitations=[];
  if(profile==='cargo-package'){
   const cargo=tool(selection.cargo,['--version']),rustc=tool(selection.rustc,['--version']);mkdirSync(join(project,'src'));
   writeFileSync(join(project,'Cargo.toml'),'[package]\nname="owned-managed-product"\nversion="0.0.0"\nedition="2021"\n[workspace]\n');
   writeFileSync(join(project,'src/main.rs'),'fn main(){std::fs::create_dir_all("generated/transient").unwrap();for i in 0..3{std::fs::write(format!("generated/transient/{}.bin",i),format!("actual Rust output {}",i)).unwrap();}std::fs::write("generated/keeper.txt","useful next input").unwrap();}\n');
   argv=[node,'-e',child+`e(${JSON.stringify(cargo.path)},['build','--offline','--manifest-path','Cargo.toml'],{stdio:'inherit',env:{...process.env,CARGO_HOME:${JSON.stringify(join(root,'cargo-home'))},RUSTC:${JSON.stringify(rustc.path)}}});e(${JSON.stringify(join(project,'target/debug/owned-managed-product'))},[],{stdio:'inherit'});`];
   details=({source})=>({kind:profile,products:[source],lockProtocol:'Actual isolated Cargo target; all owned compiler/product children terminal; no foreign lock reuse',operation:'settled'});tools=[cargo.identity,rustc.identity];
  }else if(profile==='gradle-java'){
   const gradle=tool(selection.gradle,['--version']);mkdirSync(join(project,'src/main/java'),{recursive:true});
   writeFileSync(join(project,'settings.gradle'),"rootProject.name='owned-managed-profile'\n");
   writeFileSync(join(project,'build.gradle'),"plugins { id 'java' }\ntasks.register('runFixture', JavaExec) { dependsOn classes; classpath=sourceSets.main.runtimeClasspath; mainClass='Main' }\n");
   writeFileSync(join(project,'src/main/java/Main.java'),'import java.nio.file.*;public class Main{public static void main(String[]args)throws Exception{Files.createDirectories(Path.of("generated/transient"));for(int i=0;i<3;i++)Files.writeString(Path.of("generated/transient/"+i+".bin"),"Actual Java output "+i);Files.writeString(Path.of("generated/keeper.txt"),"useful next input");}}\n');
   argv=[gradle.path,'--offline','--no-daemon','--console=plain','--gradle-user-home',join(root,'gradle-home'),'runFixture'];details=()=>({kind:profile,tasks:['compileJava','runFixture'],runtime:'build-only'});tools=[gradle.identity];
  }else if(profile==='formal-model'){
   const lean=tool(selection.lean,['--version']),bend=tool(selection.bend,['version']);
   writeFileSync(join(project,'Model.lean'),'theorem current_basis_preserved (x : Nat) : x = x := rfl\n#print axioms current_basis_preserved\ndef main : IO Unit := IO.println "Owned theorem and axiom audit completed"\n');
   const proof=join(installed,'core/PROOF.bend');
   argv=[node,'-e',child+`e(${JSON.stringify(lean.path)},['--run','Model.lean'],{stdio:'inherit'});e(${JSON.stringify(bend.path)},[${JSON.stringify(proof)},'--verdict'],{stdio:'inherit',env:{...process.env,PATH:${JSON.stringify(dirname(lean.path)+delimiter)}+process.env.PATH,BEND_NO_TELEMETRY:'1'}});`+staged];
   details=()=>({kind:profile,ruleDigest:hash(readFileSync(proof)),modelDigest:hash(readFileSync(join(project,'Model.lean'))),toolchainDigest:hash(JSON.stringify([lean.identity,bend.identity])),result:'proved',counterexamples:[]});tools=[lean.identity,bend.identity];
  }else if(profile==='node-web'){
   writeFileSync(join(project,'site.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';test('authored source remains the next build input',()=>assert.equal('<h1>owned</h1>'.includes('owned'),true));\n");
   argv=[node,'-e',child+`e(${JSON.stringify(node)},['--test','site.test.mjs'],{stdio:'inherit'});`+staged];details=()=>({kind:profile,product:'private-preview',browser:'none'});tools=[{name:'Node',version:process.version,digest:hash(readFileSync(node))}];
  }else if(profile==='native-review'){
   const clang=tool(selection.clang,['--version']),observer=join(project,'observer.c'),binary=join(project,'observer');
   writeFileSync(observer,'#include <stdio.h>\n#include <string.h>\nint main(int argc,char**argv){if(argc>1&&strcmp(argv[1],"negative")==0){fprintf(stderr,"Independent negative input refused\\n");return 7;}double z[3]={0.0,0.5,1.0};for(int i=0;i<3;i++)if(z[i]<0||z[i]>1)return 2;puts("Bounded native depth fixture passed");return 0;}\n');
   argv=[node,'-e',child+`const f=require('node:fs');e(${JSON.stringify(clang.path)},['observer.c','-o','observer'],{stdio:'inherit'});e(${JSON.stringify(binary)},[],{stdio:'inherit'});let negative;try{e(${JSON.stringify(binary)},['negative'],{stdio:'pipe'});}catch(error){negative={status:error.status,stderr:error.stderr.toString()};}if(negative?.status!==7)throw Error('Expected independent negative was not observed');f.writeFileSync('negative-witness.json',JSON.stringify(negative));`+staged.replace("const f=require('node:fs');",'')];
   details=({source})=>({kind:profile,fixtureId:'owned-depth-observer',observerDigest:hash(readFileSync(observer)),review:'reviewed',witnesses:[source]});tools=[clang.identity];limitations=['Owned compiled depth/negative observer only; no game, GPU, display, or live review harness is claimed.'];
  }else if(profile==='edge-deployment'){
   const request={operation:'owned-local-preparation',providerDispatch:'not-started',source:'owned fixture'};
   writeFileSync(join(project,'original-provider-request.json'),JSON.stringify(request)+'\n');
   argv=[node,'-e',staged];details=()=>({kind:profile,requestDigest:hash(JSON.stringify(request)),provider:'not-started'});tools=[{name:'Node',version:process.version,digest:hash(readFileSync(node))}];limitations=['Local pre-deployment preparation only; no credentials, remote request, accepted/deployed/verified provider result, or external cleanup was selected.'];
  }else throw Error('No actual native tool fixture is qualified for '+profile);
  return {profile,argv,tools,details,limitations};
 }}));
}
