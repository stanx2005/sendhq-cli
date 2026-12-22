import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../lib/client.mjs';

test('the CLI entry point prints help without credentials', () => {
  const bin = fileURLToPath(new URL('../bin/sendhq.mjs', import.meta.url));
  assert.match(execFileSync(process.execPath, [bin, '--help'], { encoding: 'utf8' }), /sendhq send --from/);
});

test('send submits JSON and prints the accepted email ID', async () => {
  let output = '';
  let errors = '';
  let calls = 0;
  const message = { from: 'sender@example.com', to: 'reader@example.net', subject: 'Example', text: 'Hello' };
  const exitCode = await run(
    ['send', '--from', message.from, '--to', message.to, '--subject', message.subject,
      '--text', message.text, '--idempotency-key', 'receipt-1'],
    { SENDHQ_API_KEY: 'fixture-key', SENDHQ_BASE_URL: 'https://api.example.test' },
    async (url, init) => {
      calls++;
      assert.equal(url, 'https://api.example.test/api/emails');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer fixture-key');
      assert.equal(init.headers['Idempotency-Key'], 'receipt-1');
      assert.deepEqual(JSON.parse(init.body), message);
      return Response.json({ id: 'accepted', object: 'email' }, { status: 202 });
    },
    {
      stdout: { write: (text) => { output += text; } },
      stderr: { write: (text) => { errors += text; } },
    },
  );
  assert.equal(exitCode, 0);
  assert.equal(errors, '');
  assert.equal(calls, 1);
  assert.deepEqual(JSON.parse(output), { id: 'accepted', object: 'email' });
});
