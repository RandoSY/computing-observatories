/* Galileo magnetometer archive loader + memory-mapped instrument fixture.
   The preserved ROM/RAM bytes are fetched from their original public archive;
   this file intentionally contains only the loader, checksums, and device model. */
(function(global){
'use strict';
const ROM_URL='https://raw.githubusercontent.com/rongarret/gll-mag-patch/master/rom%20image';
const RAM_URL='https://raw.githubusercontent.com/rongarret/gll-mag-patch/master/ram%20image';
const EXPECTED_ROM_CRC='779E96F2', EXPECTED_RAM_CRC='A06242CA';

function crc32(bytes){
  let c=0xFFFFFFFF;
  for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xEDB88320:0);}
  return ((c^0xFFFFFFFF)>>>0).toString(16).toUpperCase().padStart(8,'0');
}
function parseArchiveImage(text,rowBytes,base){
  const pairs=[];
  for(const line of String(text).split(/\r?\n/)){
    const m=/^\s*([0-9A-F]+)\s+(.+)$/i.exec(line); if(!m)continue;
    const addr=parseInt(m[1],16);
    const vals=(m[2].match(/\b[0-9A-F]{1,2}\b/gi)||[]).slice(0,rowBytes).map(x=>parseInt(x,16));
    if(vals.length===rowBytes)pairs.push({addr,vals});
  }
  if(!pairs.length)throw new Error('No archive image rows found');
  const lo=Math.min(...pairs.map(x=>x.addr)), hi=Math.max(...pairs.map(x=>x.addr+rowBytes));
  if(lo!==base)throw new Error(`Image starts at $${lo.toString(16)}, expected $${base.toString(16)}`);
  const out=new Uint8Array(hi-base);
  for(const p of pairs)out.set(p.vals,p.addr-base);
  return out;
}
async function fetchText(url){const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw new Error(`${r.status} ${r.statusText}`);return await r.text();}
async function readFileText(file){return await file.text();}

class GalileoMagnetometer {
  constructor(memory,{onEvent=()=>{}}={}){
    this.mem=memory;this.onEvent=onEvent;this.active=false;this.loaded=false;this.snapshot=null;
    this.rom=null;this.ram=null;this.shadow=new Uint8Array(0x1000);this.protect=new Array(8).fill(false);
    this.fields=[120,-80,420,100,-60,390];this.selectedChannel=0;this.adc=0;this.mulX=0;this.mulY=0;this.mulResult=0;
    this.switches=new Map();this.interrupts=0;this.counter=0;this.autoInterrupt=true;this.rti=true;this.nextIrqMs=0;
    this.cpu=null;this.archive={romCRC:null,ramCRC:null};
  }
  bindCPU(cpu){this.cpu=cpu}
  event(s){this.onEvent(String(s))}
  async loadFromArchive(){
    this.event('Fetching preserved ROM/RAM from original gll-mag-patch archive…');
    const [rt,mt]=await Promise.all([fetchText(ROM_URL),fetchText(RAM_URL)]);
    return this.loadTexts(rt,mt);
  }
  loadTexts(romText,ramText){
    const rom=parseArchiveImage(romText,16,0x0000), ram=parseArchiveImage(ramText,8,0x4000);
    if(rom.length!==0x1000)throw new Error(`ROM length ${rom.length}, expected 4096`);
    if(ram.length!==0x700)throw new Error(`RAM preserved length ${ram.length}, expected 1792`);
    const rc=crc32(rom), mc=crc32(ram);
    if(rc!==EXPECTED_ROM_CRC)throw new Error(`ROM CRC ${rc}, expected ${EXPECTED_ROM_CRC}`);
    if(mc!==EXPECTED_RAM_CRC)throw new Error(`RAM CRC ${mc}, expected ${EXPECTED_RAM_CRC}`);
    this.rom=rom;this.ram=ram;this.loaded=true;this.archive={romCRC:rc,ramCRC:mc};
    this.event(`Archive images verified: ROM ${rc}, RAM ${mc}.`);
    return {rom,ram,romCRC:rc,ramCRC:mc};
  }
  async loadFiles(romFile,ramFile){
    if(!romFile||!ramFile)throw new Error('Choose both ROM and RAM archive text files');
    return this.loadTexts(await readFileText(romFile),await readFileText(ramFile));
  }
  install(){
    if(!this.loaded)throw new Error('Load the preserved images first');
    if(!this.active)this.snapshot=this.mem.slice();
    this.mem.fill(0);this.mem.set(this.rom,0x0000);this.mem.set(this.ram,0x4000);
    this.shadow.fill(0);this.protect.fill(false);this.switches.clear();this.interrupts=0;this.counter=0;this.selectedChannel=0;this.adc=0;
    this.mulX=this.mulY=this.mulResult=0;this.active=true;this.nextIrqMs=0;
    this.event('Installed GLL ROM at $0000–$0FFF and RAM image at $4000–$46FF.');this.event('Archive compatibility: $7033 supplies RET ($70) for ENABLE-INT codefield execution.');
  }
  restore(){
    if(this.snapshot)this.mem.set(this.snapshot);
    this.active=false;this.nextIrqMs=0;this.event('Restored COSMAC/Forth laboratory memory image.');
  }
  setField(i,v){this.fields[i]=Math.max(-2048,Math.min(2047,Number(v)||0))}
  adcFor(ch){
    // 1983 source: 0-2 inboard XYZ, 3 inboard ref GND, 4-6 outboard XYZ,
    // 7 outboard ref GND, 8..15 housekeeping. Values below are deterministic
    // electrical fixtures, not flight-calibration claims.
    let raw=0;
    if(ch>=0&&ch<=2)raw=this.fields[ch];
    else if(ch>=4&&ch<=6)raw=this.fields[ch-1];
    else if(ch===8)raw=1200;else if(ch===9)raw=1000;else if(ch===10)raw=-1200;
    else if(ch===11)raw=1500;else if(ch===12)raw=250;else if(ch===13)raw=900;else if(ch===14)raw=-1500;
    if(this.switches.get(0x74F5)&&(ch===0||ch===4))raw=1024;
    return Math.max(0,Math.min(4095,Math.round(raw+2048)));
  }
  status7002(){return (this.switches.get(0x74F0)?1:0)|(this.switches.get(0x74F1)?2:0)|(this.switches.get(0x74F2)?4:0)|(this.switches.get(0x74F3)?8:0)|(this.switches.get(0x74F4)?16:0)|(this.switches.get(0x74F5)?32:0)}
  status7003(){return (this.switches.get(0x74F6)?1:0)|(this.switches.get(0x74F8)?2:0)|(this.switches.get(0x74F9)?4:0)|(this.switches.get(0x74FA)?8:0)|(this.switches.get(0x74FB)?16:0)|(this.switches.get(0x74F7)?32:0)}
  block(addr,n){const a=addr&0xFFFF;return Array.from(this.mem.slice(a,Math.min(0x10000,a+Math.max(0,Number(n)||0))))}
  cdsDMAWrite(addr,bytes,label='CDS DMA'){
    if(!this.active)throw new Error('Boot Galileo before using the CDS interface');
    if(this.switches.get(0x74F0))throw new Error('CDS DMA fixture is disabled while Bank 0/4 are swapped');
    const a=addr&0xFFFF, data=Array.from(bytes,x=>Number(x)&255);
    if(a<0x4E00||a+data.length>0x5000)throw new Error('CDS DMA target must remain inside $4E00-$4FFF communication RAM');
    this.mem.set(data,a);this.event(`${label}: ${data.length} byte(s) → $${a.toString(16).toUpperCase().padStart(4,'0')}`);return data.length;
  }
  queueCommand(fn,cmd){if(this.mem[0x4E40]||this.mem[0x4E41])throw new Error('Command input buffer $4E40/$4E41 is busy');return this.cdsDMAWrite(0x4E40,[fn,cmd],'CDS command DMA')}
  dmaTimeSector(timeBytes,sectorBytes){
    if(timeBytes.length>16||sectorBytes.length>16)throw new Error('Time/sector DMA accepts at most 16 bytes per documented input buffer');
    this.mem.fill(0,0x4E20,0x4E40);this.cdsDMAWrite(0x4E20,timeBytes,'CDS time DMA');this.cdsDMAWrite(0x4E30,sectorBytes,'CDS sector DMA');
  }
  statusText(){const hx=(v,n=2)=>Number(v).toString(16).toUpperCase().padStart(n,'0'),r=(a,n)=>Array.from(this.mem.slice(a,a+n)).map(x=>hx(x)).join(' ');return `GALILEO STATUS\n$7002=${hx(this.status7002())}  $7003=${hx(this.status7003())}  CMDPTR $4FF0=${hx(this.mem[0x4FF0])}\nCMD IN $4E40: ${r(0x4E40,4)}\nTIME IN $4E20: ${r(0x4E20,8)}\nCURRENT $4EE0: ${r(0x4EE0,16)}\nDATA A $4E00: ${r(0x4E00,16)}\nDATA B $4F00: ${r(0x4F00,16)}\n`}

  controlOn(v){return v===0xBB||v===0xAB} // archive docs say BB=ON; one later line says AB/AA
  controlOff(v){return v===0xAA}
  memoryRead(a){
    if(!this.active)return undefined;a&=0xFFFF;
    // The 1983 MAG documentation says $74F0 swaps Bank 0 (ROM) and Bank 4
    // (RAM). Keep physical images in mem[0000..0FFF] and mem[4000..4FFF],
    // and translate CPU-visible reads only while the swap is asserted.
    const swapped=!!this.switches.get(0x74F0);
    if(swapped&&a<0x1000)return this.mem[0x4000+a];
    if(swapped&&a>=0x4000&&a<0x5000)return this.mem[a-0x4000];
    if(a<0x7000||a>0x7FFF)return undefined;
    // Archive-derived GLL hardware codefield. ENABLE-INT has code-field
    // address $7033. RET ($70), followed by the preserved $DF byte in the
    // word body, restores X=RD, P=RF/NEXT and enables interrupts in one 1802
    // instruction. This is an inference from the image + CPU semantics.
    if(a===0x7033)return 0x70;
    if(a===0x7002)return this.status7002();
    if(a===0x7003)return this.status7003();
    if((a&0xFF00)===0x7000){
      const ch=(a>>3)&0x0F, sel=a&7;this.selectedChannel=ch;this.adc=this.adcFor(ch);
      if(sel===0)return this.adc&0xFF;if(sel===1)return (this.adc>>8)&0xFF;if(sel===4)return 0xFF;
    }
    if((a&0xFF00)===0x7200){switch(a&0x0F){case 2:return this.mulResult&0xFF;case 3:return (this.mulResult>>8)&0xFF;}}
    if((a&0xFF00)===0x7500)return this.counter&0xFF;
    return this.shadow[a&0x0FFF];
  }
  writeRAM(pa,v,label='RAM'){
    if(pa>=0x4000&&pa<0x4800&&this.protect[(pa>>8)&7]){this.event(`Protected ${label} write blocked $${pa.toString(16).padStart(4,'0')}`);return true;}
    this.mem[pa&0xFFFF]=v&0xFF;return true;
  }
  memoryWrite(a,v){
    if(!this.active)return false;a&=0xFFFF;v&=0xFF;
    const swapped=!!this.switches.get(0x74F0);
    if(a<0x1000){
      if(swapped)return this.writeRAM(0x4000+a,v,'banked RAM');
      this.event(`ROM write blocked $${a.toString(16).padStart(4,'0')} ← ${v.toString(16).padStart(2,'0')}`);return true;
    }
    if(a>=0x4000&&a<0x5000){
      if(swapped){this.event(`Bank-swapped ROM write blocked $${a.toString(16).padStart(4,'0')}`);return true;}
      return this.writeRAM(a,v);
    }
    if(a<0x7000||a>0x7FFF)return false;
    this.shadow[a&0x0FFF]=v;
    if((a&0xFF00)===0x7000){const ch=(a>>3)&0x0F,sel=a&7;this.selectedChannel=ch;if(sel===0||sel===1)this.adc=this.adcFor(ch);return true;}
    if((a&0xFF00)===0x7200){switch(a&0x0F){case 0:this.mulX=v;break;case 1:this.mulY=v;this.mulResult=(this.mulX*this.mulY)&0xFFFF;break;}return true;}
    if(a>=0x74F0&&a<=0x74FB){
      const on=this.controlOn(v),off=this.controlOff(v);if(!on&&!off)return true;
      if(a>=0x74F8&&a<=0x74FB&&on){if(!this.switches.get(0x74F6)){this.event(`Flip command $${a.toString(16).toUpperCase()} ignored: FLIP POWER is off`);return true;}for(let x=0x74F8;x<=0x74FB;x++)this.switches.set(x,false);this.switches.set(a,true);return true;}
      this.switches.set(a,on);
      if(a===0x74F6&&off)for(let x=0x74F8;x<=0x74FB;x++)this.switches.set(x,false);
      return true;
    }
    if((a&0xFF00)===0x7700&&(a&0x0F)===0){const page=(a>>4)&0x0F;if(page<8){if(this.controlOn(v))this.protect[page]=true;else if(this.controlOff(v))this.protect[page]=false;}return true;}
    return true;
  }
  injectInterrupt(now=performance.now(),forceRTI=this.rti){
    if(!this.active||!this.cpu)return false;this.cpu.setEF(1,!!forceRTI);this.counter=(this.counter+1)&0xFFFF;
    const ok=this.cpu.interrupt();if(ok){this.interrupts++;this.event(`IRQ ${this.interrupts}: ${forceRTI?'RTI / EF1 asserted':'counter / EF1 clear'} at PC $${this.cpu.PC.toString(16).padStart(4,'0')}`);}
    this.nextIrqMs=now+1000/30;return ok;
  }
  maybeInterrupt(now){
    if(!this.active||!this.autoInterrupt)return;
    if(!this.nextIrqMs)this.nextIrqMs=now+1000/30;
    if(now>=this.nextIrqMs)this.injectInterrupt(now,this.rti);
  }
}

class GalileoFlightBridge{
  constructor(memory,CPU,galileo){this.mem=memory;this.CPU=CPU;this.galileo=galileo;this.calls=0;this.steps=0;this.last='—';this.lastSteps=0;this.state='inactive';this.io={input:{},output:{},q:()=>{},memoryRead:(a,k)=>galileo.memoryRead(a,k),memoryWrite:(a,v,k)=>galileo.memoryWrite(a,v,k)};for(let p=1;p<=7;p++){this.io.input[p]=()=>0;this.io.output[p]=()=>{}}}
  snapshotDevice(){return {shadow:this.galileo.shadow.slice(),protect:[...this.galileo.protect],switches:new Map(this.galileo.switches),selectedChannel:this.galileo.selectedChannel,adc:this.galileo.adc,mulX:this.galileo.mulX,mulY:this.galileo.mulY,mulResult:this.galileo.mulResult,counter:this.galileo.counter}}
  restoreDevice(d){this.galileo.shadow.set(d.shadow);this.galileo.protect.splice(0,this.galileo.protect.length,...d.protect);this.galileo.switches=new Map(d.switches);for(const k of ['selectedChannel','adc','mulX','mulY','mulResult','counter'])this.galileo[k]=d[k]}
  _pack(stack,top=0x6300){let sp=top;for(const raw of stack){const v=Number(raw)&0xFFFF;sp-=2;this.mem[sp]=v>>8;this.mem[sp+1]=v&255}return sp}
  _unpack(sp,top=0x6300){if(sp>top||((top-sp)&1))throw new Error('FLIGHT STACK CORRUPTION');const n=(top-sp)>>1;if(n>256)throw new Error('FLIGHT STACK OVERFLOW');const out=[];for(let a=top-2;a>=sp;a-=2)out.push((this.mem[a]<<8)|this.mem[a+1]);return out}
  invokeForth(name,meta,stack){
    if(!this.galileo.active)throw new Error('GALILEO IMAGE NOT ACTIVE — load and boot it first');if(!meta||!meta.callable)throw new Error('FLIGHT WORD NOT QUALIFIED FOR DIRECT CALL: '+name);if(this.galileo.switches.get(0x74F0))throw new Error('DIRECT FLIGHT CALL DISABLED WHILE BANK 0/4 ARE SWAPPED');
    const ram=this.mem.slice(0x4000,0x5000),scratch=this.mem.slice(0x6000,0x6400),dev=this.snapshotDevice(),c=new this.CPU(this.mem,this.io);this.state='running';
    try{
      const cfa=(Number(meta.address)-2)&0xFFFF,sp=this._pack(stack);this.mem[0x6000]=cfa>>8;this.mem[0x6001]=cfa&255;this.mem[0x6002]=0x60;this.mem[0x6003]=0xF0;this.mem[0x60F0]=0x60;this.mem[0x60F1]=0xF2;this.mem[0x60F2]=0x00;
      c.R.fill(0);c.R[13]=0x6000;c.R[14]=sp;c.R[2]=0x6200;c.R[12]=0x4700;c.R[15]=0x0006;c.P=15;c.X=14;c.IE=0;c.idle=false;c.halted=false;
      let n=0;while(!c.idle&&!c.halted&&n<500000){const r=c.step();if(!r||r.cycles<=0)break;n++}
      if(!c.idle||c.PC!==0x60F3)throw new Error(`FLIGHT WORD ${name} DID NOT RETURN THROUGH THE VERIFIED TRAMPOLINE (PC $${c.PC.toString(16).toUpperCase().padStart(4,'0')})`);
      const out=this._unpack(c.R[14]);stack.splice(0,stack.length,...out);this.calls++;this.steps+=n;this.last=name;this.lastSteps=n;this.state='OK';this.galileo.event(`Flight Forth ${name}: ${n} native instruction(s), stack depth ${out.length}.`);return out;
    }catch(e){this.mem.set(ram,0x4000);this.restoreDevice(dev);this.state='ROLLED BACK';throw e}finally{this.mem.set(scratch,0x6000)}
  }
  runIRQSubroutine(name,entry){
    if(!this.galileo.active)throw new Error('GALILEO IMAGE NOT ACTIVE');if(this.galileo.switches.get(0x74F0))throw new Error('IRQ SUBROUTINE CALL DISABLED WHILE BANK 0/4 ARE SWAPPED');
    const ram=this.mem.slice(0x4000,0x5000),scratch=this.mem.slice(0x6000,0x6100),dev=this.snapshotDevice(),c=new this.CPU(this.mem,this.io);this.state='running';
    try{this.mem[0x60F2]=0;c.R.fill(0);c.R[1]=0x60F2;c.R[3]=entry&0xFFFF;c.P=3;c.X=2;c.IE=0;c.idle=false;c.halted=false;let n=0;while(!c.idle&&!c.halted&&n<250000){const r=c.step();if(!r||r.cycles<=0)break;n++}if(!c.idle||c.PC!==0x60F3)throw new Error(`${name} DID NOT RETURN THROUGH R1 TRAMPOLINE`);this.calls++;this.steps+=n;this.last=name;this.lastSteps=n;this.state='OK';this.galileo.event(`Flight IRQ subroutine ${name}: ${n} native instruction(s).`);return n}catch(e){this.mem.set(ram,0x4000);this.restoreDevice(dev);this.state='ROLLED BACK';throw e}finally{this.mem.set(scratch,0x6000)}
  }
}

const api={GalileoMagnetometer,GalileoFlightBridge,parseArchiveImage,crc32,ROM_URL,RAM_URL,EXPECTED_ROM_CRC,EXPECTED_RAM_CRC};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
global.GalileoMAG=api;
})(typeof window!=='undefined'?window:globalThis);
