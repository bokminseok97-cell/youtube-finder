// ===== 로그인·회원가입 (Firebase Authentication) =====
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { firebaseConfig } from './firebase-config.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = 'ko';

let busy = false;

const nav = document.querySelector('#auth-nav');
const authBox = document.querySelector('#auth-box');

// 로그인 후 돌아갈 페이지 (login.html?next=study.html)
function goNext() {
  const next = new URLSearchParams(location.search).get('next');
  location.href = (next && /^[\w-]+\.html$/.test(next)) ? next : 'index.html';
}

// ===== 로그인 상태가 바뀔 때마다 =====
onAuthStateChanged(auth, function (user) {
  // 다른 파일(finder.js, video.js)에서도 로그인 상태를 알 수 있게
  window.currentUser = user;
  window.dispatchEvent(new CustomEvent('authchange'));

  // 상단 메뉴
  if (nav) {
    if (user) {
      const name = user.displayName || user.email.split('@')[0];
      nav.innerHTML = '<span class="nav-user"></span><button type="button" class="nav-link nav-logout">로그아웃</button>';
      nav.querySelector('.nav-user').textContent = name + ' 님';
      nav.querySelector('.nav-logout').addEventListener('click', function () {
        signOut(auth);
      });
    } else {
      nav.innerHTML =
        '<a href="login.html" class="nav-link">로그인</a>' +
        '<a href="login.html?mode=signup" class="nav-btn">회원가입</a>';
    }
  }

  // 로그인 페이지인데 이미 로그인되어 있으면 이동
  if (user && authBox && !busy) {
    goNext();
  }
});

// ===== 로그인 페이지 =====
if (authBox) {
  const tabs = authBox.querySelectorAll('.auth-tab');
  const form = document.querySelector('#auth-form');
  const nicknameInput = document.querySelector('#nickname');
  const emailInput = document.querySelector('#email');
  const passwordInput = document.querySelector('#password');
  const password2Input = document.querySelector('#password2');
  const submitButton = document.querySelector('#submit-btn');
  const googleButton = document.querySelector('#google-btn');
  const resetButton = document.querySelector('#reset-btn');
  const message = document.querySelector('#auth-message');

  const startMode = new URLSearchParams(location.search).get('mode') === 'signup' ? 'signup' : 'login';
  setMode(startMode);

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      setMode(tab.dataset.mode);
    });
  });

  function setMode(mode) {
    authBox.dataset.mode = mode;
    tabs.forEach(function (t) { t.classList.toggle('active', t.dataset.mode === mode); });
    submitButton.textContent = mode === 'signup' ? '회원가입' : '로그인';
    passwordInput.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    showMessage('');
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const mode = authBox.dataset.mode;
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (mode === 'signup') {
      const nickname = nicknameInput.value.trim();
      if (!nickname) return showMessage('닉네임을 입력해 주세요.');
      if (password.length < 6) return showMessage('비밀번호는 6자 이상으로 해주세요.');
      if (password !== password2Input.value) return showMessage('비밀번호가 서로 달라요. 다시 확인해 주세요.');
    }

    busy = true;
    submitButton.disabled = true;
    showMessage(mode === 'signup' ? '가입하는 중이에요...' : '로그인하는 중이에요...', 'info');

    try {
      if (mode === 'signup') {
        const result = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(result.user, { displayName: nicknameInput.value.trim() });
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      goNext();
    } catch (error) {
      console.error(error);
      showMessage(toKoreanError(error.code));
      busy = false;
      submitButton.disabled = false;
    }
  });

  googleButton.addEventListener('click', async function () {
    busy = true;
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      goNext();
    } catch (error) {
      console.error(error);
      showMessage(toKoreanError(error.code));
      busy = false;
    }
  });

  resetButton.addEventListener('click', async function () {
    const email = emailInput.value.trim();
    if (!email) return showMessage('이메일을 입력한 뒤 다시 눌러주세요.');
    try {
      await sendPasswordResetEmail(auth, email);
      showMessage('비밀번호 재설정 메일을 보냈어요. 메일함(스팸함 포함)을 확인해 주세요.', 'success');
    } catch (error) {
      console.error(error);
      showMessage(toKoreanError(error.code));
    }
  });

  function showMessage(text, type) {
    message.textContent = text;
    message.className = 'auth-message' + (type ? ' ' + type : '');
  }
}

function toKoreanError(code) {
  const messages = {
    'auth/invalid-email': '이메일 형식이 올바르지 않아요.',
    'auth/email-already-in-use': '이미 가입된 이메일이에요. 로그인해 주세요.',
    'auth/weak-password': '비밀번호가 너무 약해요. 6자 이상으로 해주세요.',
    'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않아요.',
    'auth/user-not-found': '가입되지 않은 이메일이에요.',
    'auth/wrong-password': '비밀번호가 맞지 않아요.',
    'auth/too-many-requests': '시도가 너무 많아요. 잠시 후 다시 해주세요.',
    'auth/popup-closed-by-user': '구글 로그인 창이 닫혔어요. 다시 시도해 주세요.',
    'auth/popup-blocked': '팝업이 차단됐어요. 브라우저에서 팝업을 허용해 주세요.',
    'auth/unauthorized-domain': '이 주소는 로그인이 허용되지 않았어요. Firebase의 승인된 도메인을 확인해 주세요.',
    'auth/operation-not-allowed': 'Firebase에서 이 로그인 방법이 꺼져 있어요. 사용 설정을 확인해 주세요.',
    'auth/network-request-failed': '인터넷 연결을 확인해 주세요.'
  };
  return messages[code] || '문제가 생겼어요. 잠시 후 다시 시도해 주세요. (' + code + ')';
}