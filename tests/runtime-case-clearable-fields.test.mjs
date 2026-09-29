import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTypeScript } from './helpers/load-typescript.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeHarness() {
  const writes = [];
  const existing = {
    id: 'case-1', owningTeamId: 'team-1', assignedToId: null,
    notes: [], escalations: [], deadlines: [], requesterEmail: 'old@example.com', sourceSystem: 'legacy',
  };
  const actor = { id: 'user-1', role: 'ADMIN', teamId: null };
  const stubs = {
    '@prisma/client': { CaseStatus: { NEW: 'NEW', IN_PROGRESS: 'IN_PROGRESS', CLOSED: 'CLOSED' }, UserRole: { ADMIN: 'ADMIN', OPERATIONS_MANAGER: 'OPERATIONS_MANAGER', CASE_WORKER: 'CASE_WORKER', TEAM_LEAD:'TEAM_LEAD',AUDITOR:'AUDITOR' }, Prisma: {} },
    '@/lib/db': { db: { $transaction: async (fn) => fn({}) } },
    '@/repositories/auditLogRepository': { createAuditLog: async () => {} },
    '@/repositories/caseRepository': { findCaseById: async () => existing, updateCaseRecord: async (_tx, _id, data) => { writes.push(data); return { ...existing, ...data, requesterEmail: data.requesterEmail, sourceSystem: data.sourceSystem }; }, createCaseRecord: async () => existing, createCaseNote: async () => {}, createAttachmentRecord: async () => {}, createDeadlineRecord: async () => {}, listCases: async () => [] },
    '@/repositories/userRepository': { findUserById: async () => null },
  };
  return { stubs, writes, existing, actor };
}

test('empty optional fields become explicit null updates', async () => {
  const h = makeHarness();
  const { updateCase } = await loadTypeScript('src/services/caseService.ts', { root, stubs: h.stubs });
  await updateCase(h.actor, 'case-1', { requesterEmail: '', sourceSystem: '' });
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].requesterEmail, null);
  assert.equal(h.writes[0].sourceSystem, null);
});

test('omitted optional fields remain undefined for partial updates', async () => {
  const h = makeHarness();
  const { updateCase } = await loadTypeScript('src/services/caseService.ts', { root, stubs: h.stubs });
  await updateCase(h.actor, 'case-1', { title: 'New title' });
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].requesterEmail, undefined);
  assert.equal(h.writes[0].sourceSystem, undefined);
});

test('scope lookup refusal prevents update', async () => {
  const h = makeHarness();
  h.stubs['@/repositories/caseRepository'].findCaseById = async () => null;
  const { updateCase } = await loadTypeScript('src/services/caseService.ts', { root, stubs: h.stubs });
  await assert.rejects(updateCase(h.actor, 'case-hidden', { requesterEmail: '' }), /not found/);
  assert.equal(h.writes.length, 0);
});
test('present nonempty values pass through, and foreign team or auditor refuse before write',async()=>{
 const h=makeHarness();const {updateCase}=await loadTypeScript('src/services/caseService.ts',{root,stubs:h.stubs});
 await updateCase(h.actor,'case-1',{requesterEmail:'new@example.test',sourceSystem:'portal'});assert.equal(h.writes[0].requesterEmail,'new@example.test');assert.equal(h.writes[0].sourceSystem,'portal');
 for(const actor of [{id:'w',role:'CASE_WORKER',teamId:'foreign'},{id:'a',role:'AUDITOR',teamId:null}]){const d=makeHarness();const m=await loadTypeScript('src/services/caseService.ts',{root,stubs:d.stubs});await assert.rejects(m.updateCase(actor,'case-1',{sourceSystem:''}),e=>e.status===403);assert.equal(d.writes.length,0);}
});
test('real team scope reaches repository and restricted notes are filtered for worker',async()=>{
 const h=makeHarness();let scope;h.existing.notes=[{id:'public',isRestricted:false},{id:'private',isRestricted:true}];
 h.stubs['@/repositories/caseRepository'].findCaseById=async(id,where)=>{assert.equal(id,'case-1');scope=where;return h.existing;};
 const {updateCase}=await loadTypeScript('src/services/caseService.ts',{root,stubs:h.stubs});const out=await updateCase({id:'w',role:'CASE_WORKER',teamId:'team-1'},'case-1',{sourceSystem:''});
 assert.deepEqual(JSON.parse(JSON.stringify(scope)),{owningTeamId:'team-1'});assert.deepEqual(Array.from(out.notes,n=>n.id),['public']);
});

