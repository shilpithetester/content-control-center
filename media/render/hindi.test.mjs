// Hindi (Devanagari) support across the media pipeline: scene plan, teleprompter, line timing, captions and the
// Hinglish caption track.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildScenePlan, validateScenePlan, verifyPlanHash} from '../contracts/scene-plan.mjs';
import {teleprompterHtml, bilingualText} from '../studio/recording-kit.mjs';
import {spokenWeight, wordsFromLines} from '../studio/voice/recordings.mjs';
import {buildCues, wrapLines, toSrt, toAltSrt, visibleLength} from './lib/captions.mjs';
import {videoCues, withHinglish} from './lib/timeline.mjs';

const fx=f=>JSON.parse(readFileSync(new URL('../fixtures/'+f,import.meta.url),'utf8'));
const record=fx('script-salt-blood-pressure-v2.json');
const hindiPlan=()=>fx('plan-salt-blood-pressure-v2.hindi.json');
const englishPlan=()=>fx('plan-salt-blood-pressure-v2.english.json');
const tokens=t=>t.split(/\s+/).filter(Boolean);

test('the Hindi plan is built from the Hindi edition and every line carries a word-for-word Hinglish copy',()=>{
 const plan=buildScenePlan(record,{language:'hindi'});
 assert.equal(plan.language,'hindi');assert.ok(plan.title_latn);
 for(const s of plan.scenes)for(const n of s.narration){assert.match(n.text,/[ऀ-ॿ]/);assert.equal(tokens(n.text).length,tokens(n.text_latn).length);}
 assert.deepEqual(plan.scenes[1].narration.map(n=>n.finding_ids),englishPlan().scenes[1].narration.map(n=>n.finding_ids));
 // The checked-in fixture matches a fresh build.
 assert.equal(hindiPlan().plan_sha256,plan.plan_sha256);
});

test('a Hindi plan without text_latn, or text_latn in another language, is refused',()=>{
 const p=hindiPlan();delete p.scenes[1].narration[0].text_latn;assert.throws(()=>validateScenePlan(p),/text_latn/);
 const q=hindiPlan();q.scenes[1].narration[0].text_latn='too few';assert.throws(()=>validateScenePlan(q),/word for word/);
 const e=englishPlan();e.scenes[1].narration[0].text_latn='x';assert.throws(()=>validateScenePlan(e),/only for Hindi/);
});

test('the teleprompter is tagged as Hindi, shows a Hinglish toggle and the English reference under each line',()=>{
 const html=teleprompterHtml(hindiPlan(),{reference:englishPlan()});
 assert.match(html,/<html lang="hi">/);assert.match(html,/Noto Sans Devanagari/);
 assert.match(html,/>Hinglish<\/button>/);assert.match(html,/class="latn[^"]*" lang="hi-Latn"/);assert.match(html,/class="ref[^"]*" lang="en"/);
 assert.match(html,/said in English/);
 const txt=bilingualText(hindiPlan(),englishPlan());assert.match(txt,/HINDI: /);assert.match(txt,/HINGLISH: /);assert.match(txt,/ENGLISH: /);
});

test('line timing weighs Hindi by visible characters, and digits count extra',()=>{
 assert.equal(spokenWeight('ज़्यादा'),3);
 assert.equal(spokenWeight('2023'),4+16);
 const w=wordsFromLines(['नमक ज़्यादा है।'],[{start_ms:0,end_ms:3000}]);
 assert.deepEqual(w.map(x=>x.text),['नमक','ज़्यादा','है।']);
});

test('captions treat । as a sentence end and wrap Hindi by visible width',()=>{
 const words=['यह','पहला','वाक्य','है।','यह','दूसरा','है।'].map((text,i)=>({text,start_ms:i*400,end_ms:i*400+350}));
 const cues=buildCues(words);assert.equal(cues.length,2);assert.equal(cues[0].text,'यह पहला वाक्य है।');
 assert.equal(visibleLength('ज़्यादा'),3);
 assert.deepEqual(wrapLines('ज़्यादा ज़्यादा ज़्यादा',10,2).length,2);
});

test('the Hinglish track has the same cue times and groups the same words',()=>{
 const words=['Sodium','जितना','ज़्यादा,','BP','उतना','ऊपर।'].map((text,i)=>({text,start_ms:i*500,end_ms:i*500+450}));
 const alt=['Sodium','jitna','zyada,','BP','utna','upar.'];
 const cues=buildCues(words.map((w,i)=>({...w,alt:alt[i]})),{maxLineChars:12,maxLines:2});
 for(const c of cues){assert.equal(tokens(c.alt_text).length,tokens(c.text).length);assert.equal(c.alt_lines.length,c.lines.length);}
 const a=toSrt(cues).split('\n').filter(l=>l.includes('-->')),b=toAltSrt(cues).split('\n').filter(l=>l.includes('-->'));
 assert.deepEqual(a,b);assert.match(toAltSrt(cues),/jitna/);
 assert.throws(()=>toAltSrt(buildCues(words)),/no Hinglish/);
});

test('video cues for a Hindi plan pick up text_latn by word position, and refuse voice words that differ from the script',()=>{
 const plan=hindiPlan();
 const manifest={scenes:plan.scenes.map(s=>{const ws=s.narration.flatMap(n=>tokens(n.text));return {scene_id:s.scene_id,duration_ms:ws.length*400+600,voice:{words:ws.map((text,i)=>({text,start_ms:i*400,end_ms:i*400+380}))}};})};
 const cues=videoCues(manifest,{maxLineChars:42,maxLines:2},plan);
 assert.ok(cues.length>20);assert.ok(cues.every(c=>c.alt_text&&!/[ऀ-ॿ]/.test(c.alt_text)));
 assert.equal(videoCues(manifest,{},englishPlan())[0].alt_text,undefined);
 const broken=structuredClone(manifest);broken.scenes[1].voice.words[2].text='बदला';
 assert.throws(()=>withHinglish(plan,broken),/word for word/);
});

test('Hindi plans carry the Hindi disclaimer, Hindi packaging with Hinglish copies, and the renderer uses Hindi labels',async()=>{
 const {DISCLAIMER,DISCLAIMER_HINDI}=await import('../contracts/scene-plan.mjs');
 const {buildInputProps,HINDI_LABELS,CORNER_LABEL,FIXED_TEXT}=await import('./lib/timeline.mjs');
 const p=hindiPlan();
 assert.equal(p.disclaimer,DISCLAIMER_HINDI);assert.equal(englishPlan().disclaimer,DISCLAIMER);
 assert.ok(p.packaging.title_options.length>=2&&p.packaging.title_options.every(t=>/[ऀ-ॿ]/.test(t.text)&&t.text_latn));
 assert.ok(p.packaging.shorts.length>=2&&p.packaging.shorts.every(s=>s.title.text_latn));
 assert.ok(!englishPlan().packaging.title_options.some(t=>t.text_latn));
 const manifest={scenes:p.scenes.map(s=>({scene_id:s.scene_id,duration_ms:2000,visuals:[],voice:{file:'v.wav',words:[]}}))};
 assert.equal(buildInputProps(p,manifest,{burnCaptions:false}).cornerLabel,HINDI_LABELS.corner);
 assert.equal(buildInputProps(englishPlan(),manifest,{burnCaptions:false}).cornerLabel,CORNER_LABEL);
 assert.ok(FIXED_TEXT.includes(HINDI_LABELS.corner));
 // The teleprompter lists the Hindi title options with the English ones under them.
 assert.match(teleprompterHtml(p,{reference:englishPlan()}),/बड़े review/);
});
