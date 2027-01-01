export const executionMethods=['capability.advertise','capability.match','execution.request','execution.get','execution.claim','execution.heartbeat','execution.finish','execution.reconcile','execution.cancel'];

// Trusted installed registration, checked against the kernel dispatch at generation.
export const kernelMethods = ['system.describe', 'context.create', 'context.get', 'context.close', 'control.get', 'schema.publish', 'schema.get', 'incident.create', 'incident.get', 'incident.update', 'graph.transact', 'graph.query', 'policy.publish', 'policy.activate', 'policy.evaluate', 'grant.issue', 'grant.revoke','view.publish','view.read','rule.publish','reaction.evaluate','transition.propose','transition.commit','transition.get'];
kernelMethods.push(...executionMethods);
kernelMethods.push('events.read','schedule.put','schedule.cancel','schedule.get');
kernelMethods.push('messages.send','messages.read','messages.ack','prompt.compose');
kernelMethods.push('incident.list');
kernelMethods.push('context.limits');
kernelMethods.push('guidance.register','guidance.refresh','guidance.review','guidance.read');
kernelMethods.push('artifact.bind','artifact.resolve','managed.configure','checkout.observe','session.attach','session.bind','session.read','session.close','work.publish','participation.claim','participation.release','stream.configure','stream.begin','stream.observe','stream.seal','managed.status','incident.reopen');
Object.freeze(kernelMethods);

export const managedMethods = Object.freeze(['bindings.discover','workspace.attach','workspace.read','matrix.assess','matrix.challenge','workspace.register','captures.read','housekeeping.record','housekeeping.read']);
export const serviceMethods = Object.freeze(['host.observe','host.produce','service.stop','housekeeping.enroll','housekeeping.verify','housekeeping.status','housekeeping.acquire','housekeeping.release','memory.hook','memory.read','memory.notice.read','memory.recovery.read','memory.assessments.read','memory.focus','memory.configure','memory.observe','memory.rebuild','memory.cancel','memory.reconcile']);
export const internalOperations=Object.freeze(['host.observe','host.produce','service.stop','memory.hook','memory.observe','memory.rebuild','memory.cancel','memory.reconcile']);
export const continuityProfile = Object.freeze(['bindings.discover','workspace.attach','workspace.read','matrix.assess','matrix.challenge','captures.read','housekeeping.record','housekeeping.read','housekeeping.status','housekeeping.acquire','housekeeping.release','context.create','incident.create','incident.update','graph.query','graph.transact','transition.propose','transition.commit','messages.send','messages.read','messages.ack','events.read','prompt.compose','memory.read','memory.notice.read','memory.recovery.read','memory.assessments.read','memory.focus','memory.configure','guidance.register','guidance.refresh','guidance.review','guidance.read','execution.cancel','execution.reconcile','checkout.observe','session.attach','session.bind','session.read','session.close','work.publish','participation.claim','participation.release','stream.configure','stream.begin','stream.observe','stream.seal','managed.status','incident.reopen']);
