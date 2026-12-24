// Website storage: staff login (Firebase Authentication) and bookings (Cloud Firestore).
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
    #login{position:fixed;inset:0;width:100vw;max-width:none;height:100dvh;max-height:none;margin:0;border-radius:0;background:var(--green);color:var(--cream);display:grid;place-items:center;padding:16px}
    #login form{width:min(380px,100%);background:var(--panel);color:var(--ink);border-radius:16px;padding:26px}
    #login h1{margin-bottom:18px}#login .btn{width:100%}#login .link{background:none;border:0;min-height:44px;width:100%;margin-top:6px;text-decoration:underline}
    #login [role=alert]{margin-bottom:12px;font-weight:500;color:var(--bad)}
  </style><form><h1 id="login-title">Dostel</h1>
    <label class="f">Email<input id="login-email" type="email" autocomplete="username" required></label>
    <label class="f">Password<input id="login-pass" type="password" autocomplete="current-password" required></label>
    <p role="alert" hidden></p>
    <button class="btn main">Log in</button><button type="button" class="link">Forgot password</button></form>`;
  box.addEventListener('cancel', e => e.preventDefault());
  document.body.append(box);
  box.showModal();
  const [form, note, go, forgot] = ['form', '[role=alert]', '.main', '.link'].map(q => box.querySelector(q));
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
  const foot = document.createElement('footer');
  foot.className = 'wrap';
  foot.style.cssText = 'padding-bottom:24px;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap';
  foot.innerHTML = '<span class="sub"></span><button class="btn" id="logout">Log out</button>';
  foot.firstChild.textContent = user.email;
  foot.lastChild.onclick = () => auth.signOut();
  document.querySelector('main').after(foot);

  // Firestore holds writes silently while offline. Refuse them instead, so "saved" always means saved.
  const online = {};
  const watch = (ref, next, error) => ref.onSnapshot({includeMetadataChanges:true}, snap => {
    online[ref.path] = !snap.metadata.fromCache;
    if (!snap.metadata.hasPendingWrites && !(snap.docs || []).some(d => d.metadata.hasPendingWrites)) next(snap);
  }, error);
  const write = job => navigator.onLine && Object.values(online).every(Boolean) ? job() : Promise.reject({code:'unavailable'});
  const wrap = ref => ({set: d => write(() => ref.set(d)), delete: () => write(() => ref.delete()), onSnapshot: (n, e) => watch(ref, n, e)});
  return {
    doc: path => wrap(db.doc(path)),
    collection: path => ({doc: id => wrap(id ? db.collection(path).doc(id) : db.collection(path).doc()), onSnapshot: (n, e) => watch(db.collection(path), n, e)}),
  };
}
