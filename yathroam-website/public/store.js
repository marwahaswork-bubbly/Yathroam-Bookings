// Website storage: staff login (Firebase Authentication), bookings and properties (Cloud Firestore).
const script = src => new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => no(new Error(`Could not load ${src}`));
  document.head.append(s);
});

const LOGIN_ERRORS = {
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No internet connection. Try again when you are online.',
  'auth/user-disabled': 'This login has been turned off.',
};

function signIn(auth) {
  const box = document.createElement('dialog');
  box.id = 'login';
  box.setAttribute('aria-labelledby', 'login-title');
  box.innerHTML = `<style>
    #login{position:fixed;inset:0;width:100vw;max-width:none;height:100dvh;max-height:none;margin:0;border:0;background:var(--ink);display:grid;place-items:center;padding:16px;box-sizing:border-box}
    #login form{width:min(380px,100%);background:var(--card);color:var(--text);border-radius:14px;padding:26px;box-sizing:border-box}
    #login h1{margin:0 0 18px;font-size:30px;font-weight:500}#login label{display:block;font-size:14px;color:var(--ink-soft);margin-bottom:14px}
    #login input{display:block;width:100%;box-sizing:border-box;margin-top:5px;font:16px Inter,sans-serif;min-height:46px;padding:9px 12px;border:1px solid var(--line);border-radius:8px}
    #login .btn{width:100%;justify-content:center;min-height:46px;font-size:15px}#login .link{background:none;border:0;min-height:44px;width:100%;margin-top:6px;text-decoration:underline;font-size:14px;color:var(--ink)}
    #login [role=alert]{margin:0 0 12px;font-weight:500;color:var(--clay);font-size:14px}
  </style><form><h1 id="login-title" class="display">Yathroam</h1>
    <label>Email<input id="login-email" type="email" autocomplete="username" required></label>
    <label>Password<input id="login-pass" type="password" autocomplete="current-password" required></label>
    <p role="alert" hidden></p>
    <button class="btn btn-primary">Log in</button><button type="button" class="link">Forgot password</button></form>`;
  box.addEventListener('cancel', e => e.preventDefault());
  document.body.append(box);
  box.showModal();
  const [form, note, go, forgot] = ['form', '[role=alert]', '.btn-primary', '.link'].map(q => box.querySelector(q));
  const [email, pass] = box.querySelectorAll('input');
  const say = text => { note.textContent = text; note.hidden = !text; };
  form.onsubmit = async e => {
    e.preventDefault();
    go.disabled = true; say('');
    try { await auth.signInWithEmailAndPassword(email.value.trim(), pass.value); }
    catch (err) { say(LOGIN_ERRORS[err.code] || 'Wrong email or password.'); go.disabled = false; }
  };
  forgot.onclick = async () => {
    if (!email.value.trim()) { say('Type your email first, then press Forgot password.'); return email.focus(); }
    try { await auth.sendPasswordResetEmail(email.value.trim()); }
    catch (err) { if (LOGIN_ERRORS[err.code]) return say(LOGIN_ERRORS[err.code]); }
    say('If that email has a login, a reset link is on its way.');
  };
  return box;
}

export async function open() {
  await script('firebase/app.js');
  await Promise.all([script('firebase/auth.js'), script('firebase/firestore.js')]);
  const config = await (await fetch('config.json', {cache:'no-cache'})).json();
  firebase.initializeApp(config);
  const auth = firebase.auth(), db = firebase.firestore();
  if (config.emulators) { auth.useEmulator('http://127.0.0.1:9099', {disableWarnings:true}); db.useEmulator('127.0.0.1', 8080); }

  let box, user = null;
  user = await new Promise(done => {
    auth.onAuthStateChanged(u => {
      if (u) { box?.close(); box?.remove(); box = null; done(u); }
      else if (user) location.reload(); // logged out here or in another tab
      else box ??= signIn(auth);
    });
  });
  // Firestore holds writes silently while offline. Refuse them instead, so "saved" always means saved.
  const online = {};
  return {
    email: user.email,
    signOut: () => auth.signOut(),
    watch: (kind, next, error) => db.collection(kind).onSnapshot({includeMetadataChanges:true}, snap => {
      online[kind] = !snap.metadata.fromCache;
      if (!snap.metadata.hasPendingWrites) next(snap.docs.map(d => ({...d.data(), id:d.id})), snap.metadata.fromCache);
    }, error),
    async write(kind, sets, dels) {
      if (!navigator.onLine || !Object.values(online).every(Boolean)) throw {code:'unavailable'};
      const jobs = [...sets.map(d => b => b.set(db.collection(kind).doc(d.id), d)), ...dels.map(id => b => b.delete(db.collection(kind).doc(id)))];
      for (let i = 0; i < jobs.length; i += 400) { // Firestore takes up to 500 changes at a time
        const batch = db.batch();
        jobs.slice(i, i + 400).forEach(job => job(batch));
        await batch.commit();
      }
    },
  };
}
