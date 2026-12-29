import {observeClock,timeDelay} from './semantic-core.mjs';

// Only numeric wake times survive a return. A clock reading, an authorization,
// a snapshot and a decision about whether to run work never do.
const earliest=times=>times.reduce((a,b)=>Math.min(a,b),Infinity);

export class MaintenanceDeadlines {
  constructor(kernel) {
    this.kernel=kernel;
    this.entries=new Map();
    this.dirty=new Set();
    this.generation=kernel.store.contextCommits;
  }
  changed(id) {
    const generation=this.kernel.store.contextCommits;
    if (generation!==this.generation+1) this.version=undefined;
    this.generation=generation;
    this.dirty.add(id);
  }
  refresh(frame) {
    const {store,executions,scheduler}=this.kernel;
    const version=store.externalVersion(),generation=store.contextCommits;
    const rebuild=this.version!==version || this.generation!==generation || this.boot!==frame.bootId;
    if (!rebuild && !this.dirty.size) return;
    // Do not publish a partial rebuild. Any failure makes the next call
    // start again from the durable store, even after a missed local event.
    this.version=undefined;
    if (rebuild) this.entries.clear();
    for (const id of rebuild?store.contextIds():this.dirty) {
      const snapshot=store.read(id),wall=[],monotonic=[];
      executions.deadlines(snapshot,frame,wall,monotonic);
      scheduler.deadlines(snapshot,wall);
      if (wall.length || monotonic.length) this.entries.set(id,{wall:earliest(wall),monotonic:earliest(monotonic)});
      else this.entries.delete(id);
    }
    if (version!==store.externalVersion() || generation!==store.contextCommits)
      throw Error('Context changed during maintenance planning');
    this.wall=Infinity;this.monotonic=Infinity;
    for (const due of this.entries.values()) {
      this.wall=Math.min(this.wall,due.wall);
      this.monotonic=Math.min(this.monotonic,due.monotonic);
    }
    this.dirty.clear();
    this.version=version;this.generation=generation;this.boot=frame.bootId;
  }
  nextDelay() {
    const k=this.kernel;
    try {
      this.refresh(observeClock(k.clock));
      // An expensive first load can itself cross a deadline.
      const now=observeClock(k.clock),delays=[];
      if (this.boot!==now.bootId) throw Error('Clock frame changed during maintenance planning');
      if (this.wall!==Infinity) delays.push(this.wall-now.wall);
      if (this.monotonic!==Infinity) delays.push(this.monotonic-now.monotonic);
      return timeDelay(delays);
    } catch {
      this.version=undefined;
      const delays=[k.executions.nextDelay(),k.scheduler.nextDelay()].filter(d=>d!==null);
      return timeDelay(delays);
    }
  }
}
