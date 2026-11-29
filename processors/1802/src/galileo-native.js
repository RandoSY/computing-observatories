/* Galileo / GLL-MAG microFORTH native primitive + threaded-colon engine.
   This is an independently assembled executable subset following the surviving
   GLL-MAG nucleus architecture. It intentionally does not claim byte identity
   with the spacecraft ROM or with FORTH, Inc.'s 1978 commercial nucleus. */
(function(global){
'use strict';
const SOURCE=`
ORG $0200
NXT: SEP R3
NEXT:
  LDA RD
  PHI R9
  LDA RD
  PLO R9
  LDA R9
  PHI R3
  LDA R9
  PLO R3
  BR NXT

CFA_LIT: WORD LIT_CODE
LIT_CODE:
  LDA RD
  PHI RB
  LDA RD
  PLO RB
  GLO RB
  DEC RE
  STR RE
  GHI RB
  DEC RE
  STR RE
  SEP RF

COLON_CODE:
  GLO RD
  DEC R2
  STR R2
  GHI RD
  DEC R2
  STR R2
  GHI R9
  PHI RD
  GLO R9
  PLO RD
  SEP RF

CFA_SEMIS: WORD SEMIS_CODE
SEMIS_CODE:
  LDA R2
  PHI RD
  LDA R2
  PLO RD
  SEP RF

CFA_PLUS: WORD BINARY
PLUS_CODE:
  ADD
  STXD
  GHI RB
  ADC
  STR RE
  SEP RF

CFA_MINUS: WORD BINARY
MINUS_CODE:
  SD
  STXD
  GHI RB
  SDB
  STR RE
  SEP RF

CFA_AND: WORD BINARY
AND_CODE:
  AND
  STXD
  GHI RB
  AND
  STR RE
  SEP RF

CFA_OR: WORD BINARY
OR_CODE:
  OR
  STXD
  GHI RB
  OR
  STR RE
  SEP RF

CFA_XOR: WORD BINARY
XOR_CODE:
  XOR
  STXD
  GHI RB
  XOR
  STR RE
  SEP RF

BINARY:
  LDA RE
  PHI RB
  LDA RE
  PLO RB
  INC RE
  SEX RE
  SEP R9

CFA_DUP: WORD DUP_CODE
DUP_CODE:
  GHI RE
  PHI RA
  GLO RE
  PLO RA
  LDA RA
  PHI RB
  LDN RA
  PLO RB
  DEC RE
  GLO RB
  STR RE
  DEC RE
  GHI RB
  STR RE
  SEP RF

CFA_DROP: WORD DROP_CODE
DROP_CODE:
  INC RE
  INC RE
  SEP RF

CFA_OVER: WORD OVER_CODE
OVER_CODE:
  INC RE
  INC RE
  LDA RE
  PHI RB
  LDN RE
  DEC RE
  DEC RE
  DEC RE
  DEC RE
  STR RE
  GHI RB
  DEC RE
  STR RE
  SEP RF

CFA_SWAP: WORD SWAP_CODE
SWAP_CODE:
  LDA RE
  PHI RB
  LDA RE
  PLO RB
  LDA RE
  PHI RA
  LDA RE
  PLO RA
  GLO RB
  DEC RE
  STR RE
  GHI RB
  DEC RE
  STR RE
  GLO RA
  DEC RE
  STR RE
  GHI RA
  DEC RE
  STR RE
  SEP RF

CFA_ROT: WORD ROT_CODE
ROT_CODE:
  LDA RE
  PHI R7
  LDA RE
  PLO R7
  LDA RE
  PHI RB
  LDA RE
  PLO RB
  LDA RE
  PHI RA
  LDA RE
  PLO RA
  GLO RB
  DEC RE
  STR RE
  GHI RB
  DEC RE
  STR RE
  GLO R7
  DEC RE
  STR RE
  GHI R7
  DEC RE
  STR RE
  GLO RA
  DEC RE
  STR RE
  GHI RA
  DEC RE
  STR RE
  SEP RF

CFA_AT: WORD AT_CODE
AT_CODE:
  LDA RE
  PHI RB
  LDN RE
  PLO RB
  DEC RE
  LDA RB
  STR RE
  INC RE
  LDN RB
  STR RE
  DEC RE
  SEP RF

CFA_STORE: WORD STORE_CODE
STORE_CODE:
  LDA RE
  PHI RA
  LDA RE
  PLO RA
  LDA RE
  STR RA
  INC RA
  LDA RE
  STR RA
  SEP RF

CFA_PLUSSTORE: WORD PLUSSTORE_CODE
PLUSSTORE_CODE:
  LDA RE
  PHI RA
  LDA RE
  PLO RA
  LDA RE
  PHI RB
  LDA RE
  PLO RB
  INC RA
  SEX RA
  GLO RB
  ADD
  STXD
  GHI RB
  ADC
  STR RA
  SEP RF

CFA_ZEROEQ: WORD ZEROEQ_CODE
ZEROEQ_CODE:
  LDA RE
  SEX RE
  OR
  BZ ZEROEQ_TRUE
  LDI $00
  BR ZEROEQ_WRITE
ZEROEQ_TRUE:
  LDI $01
ZEROEQ_WRITE:
  STR RE
  DEC RE
  LDI $00
  STR RE
  SEP RF

CFA_ZEROLESS: WORD ZEROLESS_CODE
ZEROLESS_CODE:
  LDA RE
  ANI $80
  BZ ZEROLESS_FALSE
  LDI $01
  BR ZEROLESS_WRITE
ZEROLESS_FALSE:
  LDI $00
ZEROLESS_WRITE:
  STR RE
  DEC RE
  LDI $00
  STR RE
  SEP RF

CFA_ONEPLUS: WORD ONEPLUS_CODE
ONEPLUS_CODE:
  INC RE
  SEX RE
  LDI $01
  ADD
  STXD
  LDI $00
  ADC
  STR RE
  SEP RF

CFA_TWOPLUS: WORD TWOPLUS_CODE
TWOPLUS_CODE:
  INC RE
  SEX RE
  LDI $02
  ADD
  STXD
  LDI $00
  ADC
  STR RE
  SEP RF

CFA_EQ: WORD EQ_CODE
EQ_CODE:
  LDA RE
  PHI RB
  LDA RE
  PLO RB
  INC RE
  SEX RE
  GLO RB
  XOR
  LBNZ EQ_FALSE
  DEC RE
  GHI RB
  XOR
  LBNZ EQ_FALSE_HIGH
  LDI $01
  LBR EQ_WRITE
EQ_FALSE:
  DEC RE
EQ_FALSE_HIGH:
  LDI $00
EQ_WRITE:
  INC RE
  STR RE
  DEC RE
  LDI $00
  STR RE
  SEP RF

CFA_LESS: WORD BINARY
LESS_CODE:
  GHI RE
  PHI R7
  GLO RE
  PLO R7
  DEC R7
  GHI RB
  SEX R7
  XOR
  ANI $80
  LBNZ LESS_SIGNS
  GLO RB
  SEX RE
  SD
  DEC RE
  GHI RB
  SEX RE
  SDB
  LBNF LESS_TRUE
  LDI $00
  LBR LESS_WRITE
LESS_TRUE:
  LDI $01
  LBR LESS_WRITE
LESS_SIGNS:
  LDN R7
  ANI $80
  LBZ LESS_SIGNS_FALSE
  LDI $01
  LBR LESS_SIGNS_WRITE
LESS_SIGNS_FALSE:
  LDI $00
LESS_SIGNS_WRITE:
  DEC RE
LESS_WRITE:
  INC RE
  STR RE
  DEC RE
  LDI $00
  STR RE
  SEP RF

CFA_MUL: WORD MUL_CODE
MUL_CODE:
  LDI $0A
  PHI R4
  LDI $00
  PLO R4
  LDA RE
  STR R4
  INC R4
  LDA RE
  STR R4
  INC R4
  LDA RE
  STR R4
  INC R4
  LDA RE
  STR R4
  INC R4
  LDI $00
  STR R4
  INC R4
  STR R4
  LDI $0A
  PHI R5
  LDI $03
  PLO R5
  LDI $0A
  PHI R6
  LDI $05
  PLO R6
  LDI $0A
  PHI R7
  LDI $00
  PLO R7
  LDI $10
  PLO R8
MUL_LOOP:
  INC R7
  SEX R7
  LDX
  SHR
  DEC R7
  LBNF MUL_SKIP_ADD
  LDN R5
  SEX R6
  ADD
  STR R6
  DEC R5
  DEC R6
  LDN R5
  ADC
  STR R6
  INC R5
  INC R6
MUL_SKIP_ADD:
  LDN R5
  SHL
  STR R5
  DEC R5
  LDN R5
  SHLC
  STR R5
  INC R5
  LDN R7
  SHR
  STR R7
  INC R7
  LDN R7
  SHRC
  STR R7
  DEC R7
  DEC R8
  GLO R8
  LBNZ MUL_LOOP
  LDN R6
  PLO RB
  DEC R6
  LDN R6
  PHI RB
  GLO RB
  DEC RE
  STR RE
  GHI RB
  DEC RE
  STR RE
  SEP RF


CFA_DIV: WORD DIV_CODE
DIV_CODE:
  LDI $0B
  PHI R4
  LDI $00
  PLO R4
  LDI $0B
  PHI R5
  LDI $02
  PLO R5
  LDI $0B
  PHI R6
  LDI $04
  PLO R6
  LDI $0B
  PHI R7
  LDI $06
  PLO R7
  LDA RE
  STR R5
  INC R5
  LDA RE
  STR R5
  DEC R5
  LDA RE
  STR R4
  INC R4
  LDA RE
  STR R4
  DEC R4
  LDI $00
  STR R6
  INC R6
  STR R6
  DEC R6
  STR R7

  LDN R4
  ANI $80
  LBZ DIV_X_POS
  LDI $01
  STR R7
  INC R4
  LDN R4
  XRI $FF
  ADI $01
  STR R4
  DEC R4
  LDN R4
  XRI $FF
  ADCI $00
  STR R4
DIV_X_POS:
  LDN R5
  ANI $80
  LBZ DIV_Y_POS
  LDN R7
  XRI $01
  STR R7
  INC R5
  LDN R5
  XRI $FF
  ADI $01
  STR R5
  DEC R5
  LDN R5
  XRI $FF
  ADCI $00
  STR R5
DIV_Y_POS:

DIV_LOOP:
  INC R4
  INC R5
  LDN R5
  SEX R4
  SD
  DEC R4
  DEC R5
  LDN R5
  SEX R4
  SDB
  LBNF DIV_DONE

  INC R4
  INC R5
  LDN R5
  SEX R4
  SD
  STR R4
  DEC R4
  DEC R5
  LDN R5
  SEX R4
  SDB
  STR R4

  INC R6
  LDN R6
  ADI $01
  STR R6
  DEC R6
  LDN R6
  ADCI $00
  STR R6
  LBR DIV_LOOP

DIV_DONE:
  LDN R7
  LBZ DIV_SIGN_DONE
  INC R6
  LDN R6
  XRI $FF
  ADI $01
  STR R6
  DEC R6
  LDN R6
  XRI $FF
  ADCI $00
  STR R6
DIV_SIGN_DONE:
  LDN R6
  PHI RB
  INC R6
  LDN R6
  PLO RB
  DEC R6
  GLO RB
  DEC RE
  STR RE
  GHI RB
  DEC RE
  STR RE
  SEP RF

CFA_NE: WORD COLON_CODE
  WORD CFA_EQ
  WORD CFA_ZEROEQ
  WORD CFA_SEMIS

CFA_GREATER: WORD COLON_CODE
  WORD CFA_SWAP
  WORD CFA_LESS
  WORD CFA_SEMIS

CFA_STOP: WORD STOP_CODE
STOP_CODE:
  IDL
`;
class GalileoNativePrimitives{
  constructor(memory,CPU,assembler){this.mem=memory;this.CPU=CPU;this.assemble=assembler;this.thread=0x0800;this.stackTop=0xE000;this.dictBase=0x1000;this.calls=0;this.instructions=0;this.threadedCalls=0;this.lastWord='—';this.lastSteps=0;this.lastSnapshot=null;this.install();}
  install(){
    const a=this.assemble(SOURCE,0);this.labels=a.labels;for(const x of a.bytes)this.mem[x.address]=x.value;
    this.cpu=new this.CPU(this.mem,{});this.cpu.traceEnabled=false;
    this.map={'+':'CFA_PLUS','-':'CFA_MINUS','*':'CFA_MUL','/':'CFA_DIV','AND':'CFA_AND','OR':'CFA_OR','XOR':'CFA_XOR','DUP':'CFA_DUP','DROP':'CFA_DROP','OVER':'CFA_OVER','SWAP':'CFA_SWAP','ROT':'CFA_ROT','@':'CFA_AT','!':'CFA_STORE','+!':'CFA_PLUSSTORE','0=':'CFA_ZEROEQ','0<':'CFA_ZEROLESS','=':'CFA_EQ','<>':'CFA_NE','<':'CFA_LESS','>':'CFA_GREATER','1+':'CFA_ONEPLUS','2+':'CFA_TWOPLUS'};
    this.nativeNames=Object.keys(this.map);this.colonMap=new Map();this.dictHere=this.dictBase;return this;
  }
  resetTelemetry(){this.calls=0;this.instructions=0;this.threadedCalls=0;this.lastWord='—';this.lastSteps=0;this.lastSnapshot=null;}
  _word(a,v){this.mem[a&0xFFFF]=(v>>8)&255;this.mem[(a+1)&0xFFFF]=v&255;return (a+2)&0xFFFF;}
  _pack(stack){let sp=this.stackTop;for(const raw of stack){const v=raw&0xFFFF;sp=(sp-1)&0xFFFF;this.mem[sp]=v&255;sp=(sp-1)&0xFFFF;this.mem[sp]=v>>8;}return sp;}
  _unpack(sp){const cells=((this.stackTop-sp)&0xFFFF)>>1,out=[];if(cells>256)throw new Error('NATIVE STACK CORRUPTION');for(let i=0;i<cells;i++){const a=(sp+i*2)&0xFFFF;out.push(((this.mem[a]<<8)|this.mem[(a+1)&0xFFFF])&0xFFFF)}out.reverse();return out;}
  cfaFor(name){name=String(name).toUpperCase();if(this.map[name])return this.labels[this.map[name]];return this.colonMap.get(name)||null;}
  compileColon(name,tokens,numberParser){
    name=String(name).toUpperCase();const cells=[];
    for(const raw of tokens){const n=numberParser(raw);if(n!==null){cells.push(this.labels.CFA_LIT,n&0xFFFF);continue}const cfa=this.cfaFor(raw);if(cfa===null){this.colonMap.delete(name);return null}cells.push(cfa)}
    const cfa=this.dictHere;let p=cfa;p=this._word(p,this.labels.COLON_CODE);for(const x of cells)p=this._word(p,x);p=this._word(p,this.labels.CFA_SEMIS);
    if(((p-this.dictBase)&0xFFFF)>0x1000)throw new Error('NATIVE DICTIONARY FULL');
    this.dictHere=p;this.colonMap.set(name,cfa);return cfa;
  }
  _runCfa(cfa,stack,name,threaded=false){
    const c=this.cpu;c.reset(false);c.R.fill(0);c.D=0;c.DF=0;c.T=0;c.IE=1;c.Q=0;c.idle=false;c.halted=false;c.pendingInterrupt=false;c.instructions=0;c.cycles=0;
    const sp=this._pack(stack),stop=this.labels.CFA_STOP;
    this._word(this.thread,cfa);this._word(this.thread+2,stop);
    c.R[14]=sp;              // S = RE
    c.R[13]=this.thread;     // I = RD
    c.R[15]=this.labels.NEXT;// F/NEXT = RF
    c.R[2]=0xF000;           // return stack
    c.P=15;c.X=0;
    let steps=0;while(!c.idle&&!c.halted&&steps<2000000){const r=c.step();if(!r||r.cycles<=0)break;steps++;}
    if(!c.idle)throw new Error('NATIVE WORD DID NOT RETURN: '+name);
    const result=this._unpack(c.R[14]);stack.splice(0,stack.length,...result);
    this.calls++;if(threaded)this.threadedCalls++;this.instructions+=steps;this.lastWord=name;this.lastSteps=steps;this.lastSnapshot=c.snapshot();return result;
  }
  exec(name,stack){name=String(name).toUpperCase();if(name==='/'&&((stack[stack.length-1]||0)&0xFFFF)===0)throw new Error('DIVIDE BY ZERO');const cfa=this.cfaFor(name);if(cfa===null)throw new Error('NO NATIVE WORD '+name);return this._runCfa(cfa,stack,name,false);}
  execColon(name,stack){name=String(name).toUpperCase();const cfa=this.colonMap.get(name);if(cfa===undefined)throw new Error('NO NATIVE COLON '+name);return this._runCfa(cfa,stack,name,true);}
}
const api={GalileoNativePrimitives,GALILEO_NATIVE_SOURCE:SOURCE};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
global.GalileoNativePrimitives=GalileoNativePrimitives;
global.GALILEO_NATIVE_SOURCE=SOURCE;
})(typeof window!=='undefined'?window:globalThis);
