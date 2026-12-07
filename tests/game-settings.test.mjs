import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {GAME_SETTINGS,GAME_SETTINGS_DATABASE_VERSION} from '../src/views/console.command-center/main/game-settings-data.ts';
import {gameSettingGroup,gameSettingMatches,gameSettingInspectCommand,gameSettingWriteCommand,gameSettingResetValue,gameSettingEditorOnly,gameSettingInspectable,gameSettingWritable} from '../src/views/console.command-center/main/game-settings-catalog.ts';
import {visibleCommandRecord} from '../src/views/console.command-center/main/ui-preferences.ts';

test('settings controls review writes through execution and inspect through the read-only query route',()=>{
 const source=readFileSync(new URL('../src/views/console.command-center/main/main.ts',import.meta.url),'utf8');
 const fn=source.match(/^function renderGameSettingsPanel\(\): void \{[\s\S]*?^}/m)[0];
 const handlers=new Map(), requests=[], errors=[];let value='25';
 const setting=GAME_SETTINGS.find(x=>x.name==='fHandScannerScanRange');
 const customPanel={innerHTML:'',querySelector(selector){if(selector==='#game-settings-results')return null;if(selector==='[data-setting-value]')return {value};return {addEventListener:(name,callback)=>handlers.set(selector,callback)};}};
 const context=vm.createContext({customPanel,resultCount:{},gameSettingsError:null,gameSettingsLoaded:true,gameSettings:[setting],query:'ScanRange',selectedGameSetting:setting.name,gameSettingLimits:new Map(),openGameSettingGroups:new Set(),gameSettingMatches,gameSettingGroup,gameSettingInspectCommand,gameSettingResetValue,gameSettingWriteCommand,gameSettingEditorOnly,gameSettingInspectable,gameSettingWritable,nativeBackendReady:true,escapeHtml:String,devFeedbackTestedClass:()=>'',devFeedbackButton:()=>'',requestExecution:request=>requests.push(request),setStatus:error=>errors.push(error),describe:String});
 vm.runInContext(stripTypeScriptTypes(fn),context);context.renderGameSettingsPanel();
 handlers.get('[data-apply-setting]')();assert.equal(requests[0].command,'setgs fHandScannerScanRange 25');assert.equal(requests[0].definition.captureOutput,undefined);assert.equal(requests[0].definition.risk,'caution');
 handlers.get('[data-reset-setting]')();assert.equal(requests[1].command,'setgs fHandScannerScanRange 10');assert.equal(requests[1].definition.captureOutput,undefined);
 handlers.get('[data-inspect-setting]')();assert.equal(requests[2].command,'getgs fHandScannerScanRange');assert.equal(requests[2].definition.captureOutput,true);
 value='1; player.kill';handlers.get('[data-apply-setting]')();assert.equal(requests.length,3);assert.equal(errors.length,1);
});

test('advanced settings are gated and numeric changes reject injection and invalid types',()=>{
 assert.equal(visibleCommandRecord({category:'Advanced Settings'},false),false);
 assert.equal(visibleCommandRecord({category:'Advanced Settings'},true),true);
 const setting=GAME_SETTINGS.find(x=>x.name==='fHandScannerScanRange');
 assert.equal(gameSettingResetValue(setting),10);
 assert.equal(gameSettingWriteCommand(setting,'50'),'setgs fHandScannerScanRange 50');
 for(const raw of ['', '1; player.kill', '1\nplayer.kill', 'NaN', 'Infinity']) assert.throws(()=>gameSettingWriteCommand(setting,raw));
 assert.throws(()=>gameSettingWriteCommand({...setting,type:'Integer'},1.5));
 assert.throws(()=>gameSettingWriteCommand({...setting,type:'Unsigned Integer'},-1));
 assert.throws(()=>gameSettingWriteCommand({...setting,type:'Boolean'},2));
 assert.throws(()=>gameSettingWriteCommand({...setting,type:'String'},1));
 assert.equal(gameSettingResetValue({...setting,masterValue:null,engineValue:null,referenceValue:null}),null);
 assert.equal(gameSettingResetValue({...setting,masterValue:8,engineValue:4,referenceValue:2}),8);
});
test('game settings preserve unique names, missing references, and supplied IDs',()=>{
 assert.equal(GAME_SETTINGS_DATABASE_VERSION,'2.0.0');
 assert.equal(GAME_SETTINGS.length,6759);
 assert.equal(new Set(GAME_SETTINGS.map(x=>x.name.toLowerCase())).size,6759);
 assert.equal(GAME_SETTINGS.filter(x=>x.formId).length,2402);
 const base=GAME_SETTINGS.find(x=>x.name==='fHandScannerBaseRange');
 assert.equal(base.formId,null);
 assert.equal(base.masterValue,null);
 assert.equal(base.referenceValue,50);
 assert.equal(GAME_SETTINGS.find(x=>x.name==='fHandScannerScanRange').formId,'000DF135');
});

test('v2 additions and corrected zero and false defaults survive import',()=>{
 for(const name of ['bThrottleDecreasesToMaxTurnRate','fCruiseModeActivationHoldTime','bInventoryCellRendererApplyInitialTransform','fSpaceshipLootingDistanceDefault','aStarMapClearColor']) assert.ok(GAME_SETTINGS.some(x=>x.name===name),name);
 const accuracy=GAME_SETTINGS.find(x=>x.name==='fAimModelAIAccuracyConeMaxExtentOffsetMax');
 assert.equal(accuracy.referenceValue,0);assert.equal(accuracy.engineValue,0);assert.equal(gameSettingResetValue(accuracy),0);
 const crowd=GAME_SETTINGS.find(x=>x.name==='bCrowdStopForPlayerConversations');
 assert.equal(crowd.engineValue,false);assert.equal(gameSettingResetValue(crowd),0);
 assert.ok(!GAME_SETTINGS.some(x=>x.name==='sAimModelAIAccuracyConeMaxExtentOffsetMax'));
 assert.equal(GAME_SETTINGS.filter(x=>x.auditStatus==='New GMST Discovered').length,153);
});

test('add-on references retain ownership without replacing the base-game reset value',()=>{
 assert.equal(GAME_SETTINGS.filter(x=>x.dlcSource).length,90);
 const cruise=GAME_SETTINGS.find(x=>x.name==='fCruiseCelestialMagnetismDeflectionMult');
 assert.equal(cruise.dlcSource,'SFBGS00D.esm');assert.equal(cruise.dlcValue,3);
 assert.equal(cruise.formId,'SFBGS00D.esm:000950CA');assert.equal(gameSettingResetValue(cruise),2.25);
 assert.ok(gameSettingMatches(cruise,'sfbgs00d'));
 assert.equal(gameSettingGroup(cruise),'MAIN / Ships');
 assert.ok(GAME_SETTINGS.filter(x=>x.dlcSource).every(x=>/\.(esm|esp|esl):[0-9A-F]{8}$/i.test(x.formId)));
 const overridden=GAME_SETTINGS.find(x=>x.name==='sMiscStatLongVehicleJumps');
 assert.equal(overridden.formId,'SFBGS004.esm:00000374');
 assert.equal(overridden.dlcSource,'ShatteredSpace.esm');
 const dlcOnly=GAME_SETTINGS.filter(x=>x.dlcSource&&x.masterValue===null&&x.engineValue===null&&gameSettingWritable(x));
 assert.equal(dlcOnly.length,6);assert.ok(dlcOnly.every(x=>gameSettingResetValue(x)===null));
});

test('editor-only and RGBA settings cannot produce numeric writes or resets',()=>{
 const editors=GAME_SETTINGS.filter(gameSettingEditorOnly),colors=GAME_SETTINGS.filter(x=>x.type==='RGBA Color');
 assert.equal(editors.length,37);assert.equal(colors.length,4);
 assert.equal(colors.find(x=>x.name==='aStarMapClearColor').referenceValue,'0,0,0,0');
 for(const entry of [...editors,...colors]) {
  assert.equal(gameSettingInspectable(entry),false);assert.equal(gameSettingWritable(entry),false);assert.equal(gameSettingResetValue(entry),null);
  assert.throws(()=>gameSettingWriteCommand(entry,1),/reference-only/);
 }
 assert.ok(gameSettingMatches(editors[0],'creationkit'));
});

test('unsigned integer types keep full range checks after workbook type renaming',()=>{
 const unsigned=GAME_SETTINGS.filter(x=>x.type==='Unsigned Integer');assert.equal(unsigned.length,94);
 for(const type of ['Unsigned Int','Unsigned Integer']) {
  const entry={...unsigned[0],type};
  assert.throws(()=>gameSettingWriteCommand(entry,-1));assert.throws(()=>gameSettingWriteCommand(entry,1.5));
  assert.throws(()=>gameSettingWriteCommand(entry,4294967296));
  assert.ok(gameSettingWriteCommand(entry,4294967295).endsWith('4294967295'));
 }
});
test('settings search and read-only commands use names rather than Form IDs',()=>{
 const setting=GAME_SETTINGS.find(x=>x.name==='uSpaceshipMaximumOwnedSpaceships');
 assert.equal(gameSettingGroup(setting),'MAIN / Ships');
 assert.ok(gameSettingMatches(setting,'ships unsigned'));
 assert.ok(gameSettingMatches(setting,'0010C4AA'));
 assert.equal(gameSettingInspectCommand(setting),'getgs uSpaceshipMaximumOwnedSpaceships');
 assert.throws(()=>gameSettingInspectCommand({...setting,name:'anything\nsetgs test 1'}));
 assert.equal(gameSettingGroup(GAME_SETTINGS.find(x=>x.name==='fHandScannerScanRange')),'MAIN / Scanner');
});

test('spreadsheet categories remain intact outside MAIN',()=>{
 for(const setting of GAME_SETTINGS.filter(x=>x.category.toUpperCase()!=='MAIN')) assert.equal(gameSettingGroup(setting),setting.category);
 assert.equal(gameSettingGroup({name:'fWeaponDamage',category:'AimModel'}),'AimModel');
 assert.equal(gameSettingGroup({name:'fSomeCamera',category:'CameraShot'}),'CameraShot');
 assert.ok(GAME_SETTINGS.some(x=>gameSettingGroup(x)==='BoostPack'));
});
