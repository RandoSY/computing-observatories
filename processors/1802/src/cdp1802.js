/* RCA CDP1802 COSMAC CPU core — browser + Node compatible.
   Instruction semantics follow RCA/Intersil CDP1802 documentation.
   All 255 defined opcode encodings are decoded; $68 is intentionally undefined. */
(function(global){
'use strict';
const u8=n=>n&0xFF, u16=n=>n&0xFFFF;
const hex=(n,w=2)=>(n>>>0).toString(16).toUpperCase().padStart(w,'0');

class CDP1802 {
  constructor(memory, io={}) {
    this.mem = memory || new Uint8Array(65536);
    this.io = io;
    this.trace=[]; this.traceLimit=512; this.traceEnabled=false;
    this.breakpoints=new Set();
    this.trapUndefined=true;
    this.reset(true);
  }
  reset(clearCounters=false){
    const first=!this.R;
    if(first){this.R=new Uint16Array(16);this.D=0;this.DF=0;this.T=0;this.EF=[false,false,false,false];}
    this.R[0]=0; // CLEAR/init resets R0; R1-RF, D, DF and T are not reset by the CDP1802
    this.P=0; this.X=0; this.IE=1; this.setQ?this.setQ(0):(this.Q=0); this.I=0; this.N=0;
    // EF1-EF4 are external pins, so their asserted states are intentionally preserved across reset.
    this.idle=false; this.halted=false; this.undefinedOpcode=null;
    this.currentPC=0; this.lastOpcode=0; this.lastMnemonic='RESET';
    this.pendingInterrupt=false; this.instructions=clearCounters?0:(this.instructions||0);
    this.cycles=clearCounters?0:(this.cycles||0); this.lastCycles=0;
    this.lastBus={kind:'reset',address:0,value:0};
  }
  get PC(){ return this.R[this.P]; }
  set PC(v){ this.R[this.P]=u16(v); }
  get RX(){ return this.R[this.X]; }
  set RX(v){ this.R[this.X]=u16(v); }
  log(kind,address,value,extra={}){
    const e={seq:(this._seq=(this._seq||0)+1),kind,address:u16(address),value:u8(value),...extra};
    this.lastBus=e; if(this.traceEnabled){this.trace.push(e); if(this.trace.length>this.traceLimit)this.trace.shift();}
    return value;
  }
  read(a,kind='read'){ a=u16(a); if(this.io&&this.io.memoryRead){const mv=this.io.memoryRead(a,kind);if(mv!==undefined&&mv!==null)return this.log(kind,a,u8(mv),{mmio:true});} return this.log(kind,a,this.mem[a]); }
  write(a,v,kind='write'){ a=u16(a); v=u8(v); if(this.io&&this.io.memoryWrite&&this.io.memoryWrite(a,v,kind)===true){this.log(kind,a,v,{mmio:true});return;} this.mem[a]=v; this.log(kind,a,v); }
  fetch(){ const a=this.PC, v=this.read(a,'opcode'); this.PC=a+1; return v; }
  imm(){ const a=this.PC, v=this.read(a,'operand'); this.PC=a+1; return v; }
  setEF(n,asserted){ if(n>=1&&n<=4)this.EF[n-1]=!!asserted; }
  setQ(v){ this.Q=v?1:0; if(this.io.q)this.io.q(this.Q); }
  portIn(port){ const f=this.io.input && this.io.input[port]; const v=f?u8(f()):0; this.log('io-in',port,v,{port}); return v; }
  portOut(port,v){ v=u8(v); this.log('io-out',port,v,{port}); const f=this.io.output&&this.io.output[port]; if(f)f(v); }
  dmaIn(v){
    const a=this.R[0]; this.write(a,v,'dma-in'); this.R[0]=u16(a+1); this.cycles++; this.lastCycles=1;
    if(this.idle && this.mode!=='load') this.idle=false;
    return v;
  }
  dmaOut(){
    const a=this.R[0],v=this.read(a,'dma-out'); this.R[0]=u16(a+1); this.cycles++; this.lastCycles=1;
    if(this.idle && this.mode!=='load') this.idle=false;
    return v;
  }
  interrupt(){
    if(!this.IE)return false;
    this.T=((this.X&15)<<4)|(this.P&15); this.X=2; this.P=1; this.IE=0; this.idle=false;
    this.cycles++; this.lastCycles=1; this.log('interrupt',this.PC,this.T,{T:this.T}); return true;
  }
  add(a,b,c=0){ const s=(a&255)+(b&255)+(c?1:0); this.D=u8(s); this.DF=s>255?1:0; }
  sub(minuend,subtrahend,borrow=0){ const r=(minuend&255)-(subtrahend&255)-(borrow?1:0); this.D=u8(r); this.DF=r>=0?1:0; }
  shortBranch(cond){
    const a=this.PC, target=this.read(a,'branch-byte');
    if(cond) this.PC=(a&0xFF00)|target; else this.PC=a+1;
  }
  longBranch(cond){
    const a=this.PC, hi=this.read(a,'branch-hi'), lo=this.read(a+1,'branch-lo');
    if(cond) this.PC=(hi<<8)|lo; else this.PC=a+2;
  }
  longSkip(cond){ if(cond)this.PC=this.PC+2; }
  condShort(n){
    switch(n){
      case 0:return true; case 1:return !!this.Q; case 2:return this.D===0; case 3:return !!this.DF;
      case 4:return this.EF[0]; case 5:return this.EF[1]; case 6:return this.EF[2]; case 7:return this.EF[3];
      case 8:return null; case 9:return !this.Q; case 10:return this.D!==0; case 11:return !this.DF;
      case 12:return !this.EF[0]; case 13:return !this.EF[1]; case 14:return !this.EF[2]; case 15:return !this.EF[3];
    }
  }
  condLong(n){
    switch(n){case 0:return true;case 1:return !!this.Q;case 2:return this.D===0;case 3:return !!this.DF;case 9:return !this.Q;case 10:return this.D!==0;case 11:return !this.DF;}
    return false;
  }
  condLongSkip(n){
    switch(n){case 5:return !this.Q;case 6:return this.D!==0;case 7:return !this.DF;case 8:return true;case 12:return !!this.IE;case 13:return !!this.Q;case 14:return this.D===0;case 15:return !!this.DF;}
    return false;
  }
  step(){
    if(this.halted)return {halted:true,cycles:0};
    if(this.pendingInterrupt&&this.IE){this.pendingInterrupt=false;this.interrupt();return {interrupt:true,cycles:1};}
    if(this.idle)return {idle:true,cycles:0};
    if(this.breakpoints.has(this.PC))return {breakpoint:true,cycles:0};
    this.currentPC=this.PC; const op=this.fetch(); this.lastOpcode=op; this.I=op>>4; this.N=op&15;
    const I=this.I,N=this.N, R=this.R;
    this.undefinedOpcode=null; let name=''; let cycles=(I===0xC)?3:2;
    switch(I){
      case 0x0:
        if(N===0){name='IDL';this.idle=true;} else {name='LDN';this.D=this.read(R[N],'data');}
        break;
      case 0x1:name='INC';R[N]=u16(R[N]+1);break;
      case 0x2:name='DEC';R[N]=u16(R[N]-1);break;
      case 0x3:
        if(N===8){name='SKP';this.PC=this.PC+1;} else {const names=['BR','BQ','BZ','BDF','B1','B2','B3','B4','SKP','BNQ','BNZ','BNF','BN1','BN2','BN3','BN4'];name=names[N];this.shortBranch(this.condShort(N));}
        break;
      case 0x4:name='LDA';this.D=this.read(R[N],'data');R[N]=u16(R[N]+1);break;
      case 0x5:name='STR';this.write(R[N],this.D,'data-write');break;
      case 0x6:
        if(N===0){name='IRX';this.RX=this.RX+1;}
        else if(N<=7){name='OUT'+N;const a=this.RX,v=this.read(a,'io-data');this.portOut(N,v);this.RX=a+1;}
        else if(N===8){name='ILL';this.undefinedOpcode=op;if(this.trapUndefined)this.halted=true;}
        else {const p=N-8;name='INP'+p;const v=this.portIn(p),a=this.RX;this.write(a,v,'io-store');this.D=v;}
        break;
      case 0x7:
        switch(N){
          case 0:{name='RET';const a=this.RX,v=this.read(a,'ret');this.RX=a+1;this.X=v>>4;this.P=v&15;this.IE=1;break;}
          case 1:{name='DIS';const a=this.RX,v=this.read(a,'ret');this.RX=a+1;this.X=v>>4;this.P=v&15;this.IE=0;break;}
          case 2:name='LDXA';{const a=this.RX;this.D=this.read(a,'data');this.RX=a+1;}break;
          case 3:name='STXD';{const a=this.RX;this.write(a,this.D,'data-write');this.RX=a-1;}break;
          case 4:name='ADC';this.add(this.D,this.read(this.RX,'alu'),this.DF);break;
          case 5:name='SDB';this.sub(this.read(this.RX,'alu'),this.D,this.DF?0:1);break;
          case 6:name='SHRC';{const old=this.DF;this.DF=this.D&1;this.D=((this.D>>>1)|(old?0x80:0))&255;}break;
          case 7:name='SMB';this.sub(this.D,this.read(this.RX,'alu'),this.DF?0:1);break;
          case 8:name='SAV';this.write(this.RX,this.T,'data-write');break;
          case 9:name='MARK';this.T=((this.X&15)<<4)|(this.P&15);this.write(R[2],this.T,'mark');this.X=this.P;R[2]=u16(R[2]-1);break;
          case 10:name='REQ';this.setQ(0);break;
          case 11:name='SEQ';this.setQ(1);break;
          case 12:name='ADCI';this.add(this.D,this.imm(),this.DF);break;
          case 13:name='SDBI';this.sub(this.imm(),this.D,this.DF?0:1);break;
          case 14:name='SHLC';{const old=this.DF;this.DF=(this.D>>7)&1;this.D=((this.D<<1)|(old?1:0))&255;}break;
          case 15:name='SMBI';this.sub(this.D,this.imm(),this.DF?0:1);break;
        } break;
      case 0x8:name='GLO';this.D=R[N]&255;break;
      case 0x9:name='GHI';this.D=(R[N]>>8)&255;break;
      case 0xA:name='PLO';R[N]=(R[N]&0xFF00)|this.D;break;
      case 0xB:name='PHI';R[N]=(R[N]&0x00FF)|(this.D<<8);break;
      case 0xC:{
        const names=['LBR','LBQ','LBZ','LBDF','NOP','LSNQ','LSNZ','LSNF','LSKP','LBNQ','LBNZ','LBNF','LSIE','LSQ','LSZ','LSDF'];name=names[N];
        if(N<=3||N>=9&&N<=11)this.longBranch(this.condLong(N));
        else if(N===4){} else this.longSkip(this.condLongSkip(N));
        break;}
      case 0xD:name='SEP';this.P=N;break;
      case 0xE:name='SEX';this.X=N;break;
      case 0xF:
        switch(N){
          case 0:name='LDX';this.D=this.read(this.RX,'data');break;
          case 1:name='OR';this.D|=this.read(this.RX,'alu');this.D&=255;break;
          case 2:name='AND';this.D&=this.read(this.RX,'alu');break;
          case 3:name='XOR';this.D^=this.read(this.RX,'alu');this.D&=255;break;
          case 4:name='ADD';this.add(this.D,this.read(this.RX,'alu'),0);break;
          case 5:name='SD';this.sub(this.read(this.RX,'alu'),this.D,0);break;
          case 6:name='SHR';this.DF=this.D&1;this.D>>>=1;break;
          case 7:name='SM';this.sub(this.D,this.read(this.RX,'alu'),0);break;
          case 8:name='LDI';this.D=this.imm();break;
          case 9:name='ORI';this.D=(this.D|this.imm())&255;break;
          case 10:name='ANI';this.D=this.D&this.imm();break;
          case 11:name='XRI';this.D=(this.D^this.imm())&255;break;
          case 12:name='ADI';this.add(this.D,this.imm(),0);break;
          case 13:name='SDI';this.sub(this.imm(),this.D,0);break;
          case 14:name='SHL';this.DF=(this.D>>7)&1;this.D=(this.D<<1)&255;break;
          case 15:name='SMI';this.sub(this.D,this.imm(),0);break;
        } break;
    }
    this.lastMnemonic=name; this.cycles+=cycles; this.lastCycles=cycles; this.instructions++;
    return {pc:this.currentPC,opcode:op,mnemonic:name,cycles,undefined:this.undefinedOpcode!==null};
  }
  run(count=1000){ let done=0,res; while(done<count&&!this.halted&&!this.idle){res=this.step(); if(res.breakpoint)break; done++;} return {steps:done,last:res}; }
  snapshot(){ return {R:Array.from(this.R),D:this.D,DF:this.DF,P:this.P,X:this.X,T:this.T,IE:this.IE,Q:this.Q,EF:[...this.EF],PC:this.PC,cycles:this.cycles,instructions:this.instructions,idle:this.idle,halted:this.halted}; }
  disassembleAt(addr){
    addr=u16(addr); const op=this.mem[addr], I=op>>4,N=op&15; let m='',len=1,operand='';
    const r='R'+N.toString(16).toUpperCase();
    if(I===0){m=N?'LDN':'IDL';if(N)m+=' '+r;}
    else if(I===1)m='INC '+r; else if(I===2)m='DEC '+r;
    else if(I===3){const a=['BR','BQ','BZ','BDF','B1','B2','B3','B4','SKP','BNQ','BNZ','BNF','BN1','BN2','BN3','BN4'][N];m=a;if(N!==8){len=2;operand='$'+hex(this.mem[u16(addr+1)]);m+=' '+operand;}}
    else if(I===4)m='LDA '+r; else if(I===5)m='STR '+r;
    else if(I===6){if(N===0)m='IRX';else if(N<=7)m='OUT '+N;else if(N===8)m='.BYTE $68 ; undefined';else m='INP '+(N-8);}
    else if(I===7){const a=['RET','DIS','LDXA','STXD','ADC','SDB','SHRC','SMB','SAV','MARK','REQ','SEQ','ADCI','SDBI','SHLC','SMBI'];m=a[N];if([12,13,15].includes(N)){len=2;operand='$'+hex(this.mem[u16(addr+1)]);m+=' '+operand;}}
    else if(I===8)m='GLO '+r; else if(I===9)m='GHI '+r; else if(I===10)m='PLO '+r; else if(I===11)m='PHI '+r;
    else if(I===12){const a=['LBR','LBQ','LBZ','LBDF','NOP','LSNQ','LSNZ','LSNF','LSKP','LBNQ','LBNZ','LBNF','LSIE','LSQ','LSZ','LSDF'];m=a[N];if(N<=3||(N>=9&&N<=11)){len=3;const target=(this.mem[u16(addr+1)]<<8)|this.mem[u16(addr+2)];m+=' $'+hex(target,4);}}
    else if(I===13)m='SEP '+r; else if(I===14)m='SEX '+r;
    else {const a=['LDX','OR','AND','XOR','ADD','SD','SHR','SM','LDI','ORI','ANI','XRI','ADI','SDI','SHL','SMI'];m=a[N];if(N>=8&&![14].includes(N)){len=2;operand='$'+hex(this.mem[u16(addr+1)]);m+=' '+operand;}}
    return {addr,opcode:op,len,text:m,bytes:Array.from({length:len},(_,i)=>this.mem[u16(addr+i)])};
  }
}

const FIXED={
 IDL:0x00,IRX:0x60,RET:0x70,DIS:0x71,LDXA:0x72,STXD:0x73,ADC:0x74,SDB:0x75,SHRC:0x76,SMB:0x77,SAV:0x78,MARK:0x79,REQ:0x7A,SEQ:0x7B,ADCI:0x7C,SDBI:0x7D,SHLC:0x7E,SMBI:0x7F,
 LBR:0xC0,LBQ:0xC1,LBZ:0xC2,LBDF:0xC3,NOP:0xC4,LSNQ:0xC5,LSNZ:0xC6,LSNF:0xC7,LSKP:0xC8,LBNQ:0xC9,LBNZ:0xCA,LBNF:0xCB,LSIE:0xCC,LSQ:0xCD,LSZ:0xCE,LSDF:0xCF,
 LDX:0xF0,OR:0xF1,AND:0xF2,XOR:0xF3,ADD:0xF4,SD:0xF5,SHR:0xF6,SM:0xF7,LDI:0xF8,ORI:0xF9,ANI:0xFA,XRI:0xFB,ADI:0xFC,SDI:0xFD,SHL:0xFE,SMI:0xFF,
 BR:0x30,BQ:0x31,BZ:0x32,BDF:0x33,B1:0x34,B2:0x35,B3:0x36,B4:0x37,SKP:0x38,BNQ:0x39,BNZ:0x3A,BNF:0x3B,BN1:0x3C,BN2:0x3D,BN3:0x3E,BN4:0x3F
};
const REGBASE={LDN:0x00,INC:0x10,DEC:0x20,LDA:0x40,STR:0x50,GLO:0x80,GHI:0x90,PLO:0xA0,PHI:0xB0,SEP:0xD0,SEX:0xE0};
const SHORT=new Set(['BR','BQ','BZ','BDF','B1','B2','B3','B4','BNQ','BNZ','BNF','BN1','BN2','BN3','BN4']);
const LONG=new Set(['LBR','LBQ','LBZ','LBDF','LBNQ','LBNZ','LBNF']);
const IMM=new Set(['ADCI','SDBI','SMBI','LDI','ORI','ANI','XRI','ADI','SDI','SMI']);
function parseNum(s,labels={}){s=(s||'').trim();if(s in labels)return labels[s];if(/^\$[0-9a-f]+$/i.test(s))return parseInt(s.slice(1),16);if(/^0x[0-9a-f]+$/i.test(s))return parseInt(s.slice(2),16);if(/^[0-9a-f]+h$/i.test(s))return parseInt(s.slice(0,-1),16);if(/^\d+$/.test(s))return parseInt(s,10);throw new Error('Bad number/label: '+s);}
function regNum(s){s=(s||'').trim().toUpperCase();const m=/^R?([0-9A-F])$/.exec(s);if(!m)throw new Error('Expected register R0-RF: '+s);return parseInt(m[1],16);}
function instructionSize(m){m=m.toUpperCase();if(SHORT.has(m)||IMM.has(m))return 2;if(LONG.has(m))return 3;return 1;}
function assemble(source,origin=0){
  const labels={}, rows=[]; let pc=origin;
  const lines=source.split(/\r?\n/);
  for(let ln=0;ln<lines.length;ln++){
    let raw=lines[ln], s=raw.replace(/;.*/,'').trim(); if(!s)continue;
    let lm=/^([A-Za-z_]\w*):/.exec(s); if(lm){labels[lm[1]]=pc;s=s.slice(lm[0].length).trim();if(!s)continue;}
    const [op0,...rest]=s.split(/\s+/), op=op0.toUpperCase(), arg=rest.join(' ').trim();
    if(op==='.ORG'||op==='ORG'){pc=parseNum(arg,labels);rows.push({ln,raw,op,arg,pc,directive:true});continue;}
    if(op==='.BYTE'||op==='DB'||op==='BYTE'){const args=arg.split(',').map(x=>x.trim()).filter(Boolean);rows.push({ln,raw,op,arg,pc,size:args.length,directive:true});pc+=args.length;continue;}
    if(op==='.WORD'||op==='DW'||op==='WORD'){const args=arg.split(',').map(x=>x.trim()).filter(Boolean);rows.push({ln,raw,op,arg,pc,size:args.length*2,directive:true});pc+=args.length*2;continue;}
    rows.push({ln,raw,op,arg,pc,size:instructionSize(op)});pc+=instructionSize(op);
  }
  const bytes=[], listing=[]; pc=origin;
  for(const row of rows){
    if(row.op==='.ORG'||row.op==='ORG'){pc=parseNum(row.arg,labels);continue;}
    const out=[]; const op=row.op, arg=row.arg;
    if(op==='.BYTE'||op==='DB'||op==='BYTE')arg.split(',').map(x=>x.trim()).filter(Boolean).forEach(x=>out.push(u8(parseNum(x,labels))));
    else if(op==='.WORD'||op==='DW'||op==='WORD')arg.split(',').map(x=>x.trim()).filter(Boolean).forEach(x=>{const v=u16(parseNum(x,labels));out.push(v>>8,v&255)});
    else if(op in REGBASE){const r=regNum(arg);if(op==='LDN'&&r===0)throw new Error(`Line ${row.ln+1}: LDN R0 is IDL and is not encodable as LDN`);out.push(REGBASE[op]|r);}
    else if(op==='OUT'||op==='INP'){const p=parseNum(arg,labels);if(p<1||p>7)throw new Error(`Line ${row.ln+1}: port must be 1..7`);out.push((op==='OUT'?0x60:0x68)|p);}
    else if(!(op in FIXED))throw new Error(`Line ${row.ln+1}: unknown mnemonic ${op}`);
    else {out.push(FIXED[op]);if(SHORT.has(op))out.push(u8(parseNum(arg,labels)));else if(LONG.has(op)){const v=u16(parseNum(arg,labels));out.push(v>>8,v&255);}else if(IMM.has(op))out.push(u8(parseNum(arg,labels)));}
    out.forEach((b,i)=>bytes.push({address:u16(pc+i),value:b}));listing.push({address:pc,bytes:[...out],source:row.raw});pc=u16(pc+out.length);
  }
  return {bytes,labels,listing};
}
function opcodeName(op){const mem=new Uint8Array(65536),c=new CDP1802(mem);mem[0]=op;return c.disassembleAt(0).text;}
const API={CDP1802,assemble,opcodeName,hex};
if(typeof module!=='undefined'&&module.exports)module.exports=API;
global.COSMAC1802=API;
})(typeof window!=='undefined'?window:globalThis);
