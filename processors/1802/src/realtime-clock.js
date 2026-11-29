/* Real-time execution scheduler for the CDP1802 core.
   The 1802 divides its input clock by 8: one machine cycle = 8 clock pulses.
   Normal instructions consume 2 machine cycles, long branch/skip group 3.
   This scheduler keeps emulated machine time locked to performance.now() while
   keeping DOM/UI work outside the hot CPU loop. */
(function(global){
'use strict';

class Realtime1802Clock {
  constructor(cpu, options={}){
    if(!cpu) throw new Error('Realtime1802Clock requires a CPU instance');
    this.cpu=cpu;
    this.clockHz=Number(options.clockHz||1_000_000);
    this.maxCatchUpMs=Number(options.maxCatchUpMs||50);
    this.maxInstructionsPerPump=Number(options.maxInstructionsPerPump||50_000);
    this.mode=options.mode||'realtime'; // realtime | turbo
    this.running=false;
    this.lastNow=null;
    this.machineCycleBudget=0;
    this.totalHostPumps=0;
    this.totalDroppedMachineCycles=0;
    this.lastPumpInstructions=0;
    this.lastPumpMachineCycles=0;
    this.lastPumpHostMs=0;
    this._meterStart=null;
    this._meterCycles=cpu.cycles||0;
    this._meterInstructions=cpu.instructions||0;
    this.metrics={
      targetClockHz:this.clockHz,
      effectiveClockHz:0,
      machineCyclesPerSecond:0,
      instructionsPerSecond:0,
      realtimeRatio:0,
      backlogMs:0,
      hostLoadPercent:0,
      sampleMs:0
    };
  }

  static get CLOCKS_PER_MACHINE_CYCLE(){ return 8; }

  setClockHz(hz){
    hz=Number(hz);
    if(!Number.isFinite(hz)||hz<=0) throw new Error('Clock frequency must be positive');
    this.clockHz=hz;
    this.metrics.targetClockHz=hz;
    // Do not preserve a large old-time debt when changing clock rate.
    const maxBudget=this.machineCyclesForMs(this.maxCatchUpMs);
    this.machineCycleBudget=Math.min(this.machineCycleBudget,maxBudget);
  }

  setMode(mode){
    if(mode!=='realtime'&&mode!=='turbo') throw new Error('Mode must be realtime or turbo');
    this.mode=mode;
    this.machineCycleBudget=0;
    this.lastNow=null;
  }

  machineCyclesForMs(ms){ return (this.clockHz/Realtime1802Clock.CLOCKS_PER_MACHINE_CYCLE)*(ms/1000); }
  msForMachineCycles(mc){ return (mc*Realtime1802Clock.CLOCKS_PER_MACHINE_CYCLE/this.clockHz)*1000; }
  emulatedSeconds(){ return ((this.cpu.cycles||0)*Realtime1802Clock.CLOCKS_PER_MACHINE_CYCLE)/this.clockHz; }

  start(now){
    this.running=true;
    this.lastNow=Number.isFinite(now)?now:null;
    this.machineCycleBudget=0;
    this._resetMeter(now);
  }

  pause(){
    this.running=false;
    this.lastNow=null;
    this.machineCycleBudget=0;
  }

  resetTiming(now){
    this.lastNow=Number.isFinite(now)?now:null;
    this.machineCycleBudget=0;
    this._resetMeter(now);
  }

  _resetMeter(now){
    this._meterStart=Number.isFinite(now)?now:null;
    this._meterCycles=this.cpu.cycles||0;
    this._meterInstructions=this.cpu.instructions||0;
    this.metrics.effectiveClockHz=0;
    this.metrics.machineCyclesPerSecond=0;
    this.metrics.instructionsPerSecond=0;
    this.metrics.realtimeRatio=0;
    this.metrics.backlogMs=0;
    this.metrics.hostLoadPercent=0;
    this.metrics.sampleMs=0;
  }

  _executeBudget(limitMachineCycles, hostDeadlineMs=Infinity, nowFn=null){
    let used=0, instructions=0, last=null;
    const cpu=this.cpu;
    // The smallest normal instruction is 2 machine cycles. Interrupt service is
    // represented by the core as 1 cycle and is checked inside step().
    while(instructions<this.maxInstructionsPerPump){
      if(Number.isFinite(hostDeadlineMs)&&nowFn&&nowFn()>=hostDeadlineMs) break;
      if(limitMachineCycles!==Infinity && limitMachineCycles-used<2) break;
      last=cpu.step();
      const c=Number(last&&last.cycles)||0;
      if(c<=0) break;
      used+=c; instructions++;
      if(cpu.halted||cpu.idle||(last&&last.breakpoint)) break;
      // Allow slight budget overshoot by a 3-cycle instruction; the negative
      // remainder is carried into the next pump by the caller.
      if(limitMachineCycles!==Infinity && used>=limitMachineCycles) break;
    }
    return {used,instructions,last};
  }

  pump(now, nowFn){
    if(!this.running) return {instructions:0,machineCycles:0,stopped:true};
    now=Number(now);
    if(!Number.isFinite(now)) throw new Error('pump(now) requires a finite timestamp in milliseconds');
    if(this.lastNow===null){ this.lastNow=now; this._resetMeter(now); return {instructions:0,machineCycles:0}; }

    const wallStart=nowFn?nowFn():now;
    let elapsed=Math.max(0,now-this.lastNow);
    this.lastNow=now;
    // Browser tabs can be suspended for seconds/minutes. Never attempt to
    // replay all missed wall time; cap catch-up and count the discarded debt.
    if(elapsed>this.maxCatchUpMs){
      const dropped=this.machineCyclesForMs(elapsed-this.maxCatchUpMs);
      this.totalDroppedMachineCycles+=dropped;
      elapsed=this.maxCatchUpMs;
    }

    let result;
    if(this.mode==='turbo'){
      const deadline=now+(this.maxCatchUpMs||8);
      result=this._executeBudget(Infinity,deadline,nowFn||(()=>now));
      this.machineCycleBudget=0;
    } else {
      this.machineCycleBudget+=this.machineCyclesForMs(elapsed);
      const maxBudget=this.machineCyclesForMs(this.maxCatchUpMs);
      if(this.machineCycleBudget>maxBudget){
        this.totalDroppedMachineCycles+=this.machineCycleBudget-maxBudget;
        this.machineCycleBudget=maxBudget;
      }
      result=this._executeBudget(this.machineCycleBudget,Infinity,null);
      this.machineCycleBudget-=result.used;
      // An instruction can overshoot by <= 1 machine cycle relative to a
      // >=2-cycle starting budget. Preserve that small negative phase error.
      const minDebt=-3;
      if(this.machineCycleBudget<minDebt)this.machineCycleBudget=minDebt;
    }

    const wallEnd=nowFn?nowFn():now;
    this.lastPumpHostMs=Math.max(0,wallEnd-wallStart);
    this.lastPumpInstructions=result.instructions;
    this.lastPumpMachineCycles=result.used;
    this.totalHostPumps++;
    this._updateMeter(now,elapsed);

    if(this.cpu.halted||this.cpu.idle||(result.last&&result.last.breakpoint)) this.running=false;
    return {instructions:result.instructions,machineCycles:result.used,last:result.last,stopped:!this.running};
  }

  _updateMeter(now,lastElapsed){
    if(this._meterStart===null){ this._resetMeter(now); return; }
    const sample=now-this._meterStart;
    if(sample<250) {
      this.metrics.backlogMs=this.msForMachineCycles(Math.max(0,this.machineCycleBudget));
      return;
    }
    const dc=(this.cpu.cycles||0)-this._meterCycles;
    const di=(this.cpu.instructions||0)-this._meterInstructions;
    const sec=sample/1000;
    const mcps=dc/sec;
    const effHz=mcps*Realtime1802Clock.CLOCKS_PER_MACHINE_CYCLE;
    this.metrics={
      targetClockHz:this.clockHz,
      effectiveClockHz:effHz,
      machineCyclesPerSecond:mcps,
      instructionsPerSecond:di/sec,
      realtimeRatio:this.clockHz?effHz/this.clockHz:0,
      backlogMs:this.msForMachineCycles(Math.max(0,this.machineCycleBudget)),
      hostLoadPercent:lastElapsed>0?Math.min(100,(this.lastPumpHostMs/lastElapsed)*100):0,
      sampleMs:sample
    };
    this._meterStart=now;
    this._meterCycles=this.cpu.cycles||0;
    this._meterInstructions=this.cpu.instructions||0;
  }
}

const api={Realtime1802Clock};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else global.COSMAC1802Realtime=api;
})(typeof window!=='undefined'?window:globalThis);
