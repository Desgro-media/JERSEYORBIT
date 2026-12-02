/* An admin's username may be an email address. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_USERNAME, passwordProblem, upsertAdmin, validUsername } from '../src/auth.js';
import { PASSWORD, setUp, signIn } from './helpers.js';

let shop, db, call;
before(async () => {
  shop = await setUp();
  ({ db, call } = shop);
});
after(() => shop?.stop());

describe('usernames', () => {
  test('a name or an email address is fine, and nothing else', () => {
    for (const ok of ['owner', 'jersey.orbit', 'a_b-c', 'shop@example.com', 'shop.owner+1@mail.example.co.in', 'abc']) assert.ok(validUsername(ok), ok);
    const tooLong = `${'a'.repeat(MAX_USERNAME - 11)}@example.com`;
    for (const bad of ['ab', '', 'two@@signs.com', 'a@b@c.com', '@example.com', 'shop@', 'has space@example.com', 'semi;colon', "quote'@example.com", 'ünï@example.com', 'UPPER@example.com', tooLong]) {
      assert.ok(!validUsername(bad), bad);
    }
    assert.ok(validUsername('a'.repeat(MAX_USERNAME)));
    assert.ok(!validUsername('a'.repeat(MAX_USERNAME + 1)));
  });

  test('an email username is saved in lower case, and signs in however it is typed', async () => {
    const made = await upsertAdmin(db, '  Shop.Owner+1@Example.com ', PASSWORD, 'staff');
    assert.equal(made.username, 'shop.owner+1@example.com');
    assert.equal(made.created, true);
    assert.match(await signIn(call, 'SHOP.owner+1@EXAMPLE.com'), /^[^=]+=.+/);
    const again = await upsertAdmin(db, 'shop.owner+1@example.com', PASSWORD);
    assert.equal(again.created, false, 'the same account, not a second one');
  });

  test('a bad one is refused with a reason that names the rule', async () => {
    await assert.rejects(upsertAdmin(db, 'two@@signs.com', PASSWORD), /Username: a name or an email address/);
    await assert.rejects(upsertAdmin(db, 'has space@example.com', PASSWORD), /Username/);
  });

  test('the database enforces the same rule', async () => {
    const add = (name) => db.query("INSERT INTO admins (username, password_hash, role) VALUES ($1, 'x', 'staff')", [name]);
    await add('direct@example.com');
    await assert.rejects(add('Upper@example.com'), { code: '23514' });
    await assert.rejects(add('a b@example.com'), { code: '23514' });
    await assert.rejects(add('x@@example.com'), { code: '23514' });
    await assert.rejects(add('ab'), { code: '23514' });
    await add('plainname');
  });

  test('the sign-in form accepts a long username, and refuses an absurd one', async () => {
    const attempt = (username) => call('POST', '/api/admin/login', { body: { username, password: 'whatever-it-is' }, headers: { 'x-jo-admin': '1' } });
    assert.equal((await attempt('a'.repeat(MAX_USERNAME))).statusCode, 401);
    assert.equal((await attempt('a'.repeat(MAX_USERNAME + 1))).statusCode, 400);
  });
});

describe('a password may not contain the username', () => {
  test('for an email, neither the whole address nor the part before the @', () => {
    assert.match(passwordProblem('x-shop.owner+1@example.com-x', 'shop.owner+1@example.com'), /username/);
    assert.match(passwordProblem('my-shopowner-secret-words', 'shopowner@example.com'), /username/);
    assert.equal(passwordProblem('correct-horse-battery', 'shopowner@example.com'), null);
    // a very short part before the @ is not treated as a name to keep out
    assert.equal(passwordProblem('correct-horse-battery', 'abc@example.com'), null);
    // plain usernames are checked as before
    assert.match(passwordProblem('my-owner-secret-words', 'owner'), /username/);
  });
});
