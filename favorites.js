// ===== 즐겨찾기 (Firestore) =====
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { auth, db } from './firebase-init.js';

const favKeys = new Set();   // 예: "channel_UCxxxx", "video_abcd"
let currentUid = null;

function makeKey(type, id) {
  return type + '_' + id;
}

// 로그인하면 내 즐겨찾기 목록 불러오기
onAuthStateChanged(auth, async function (user) {
  favKeys.clear();
  currentUid = user ? user.uid : null;

  if (user) {
    try {
      const snap = await getDocs(collection(db, 'users', user.uid, 'favorites'));
      snap.forEach(function (d) { favKeys.add(d.id); });
    } catch (error) {
      console.error('즐겨찾기 불러오기 실패', error);
    }
  }
  refreshButtons();
});

// ☆ ↔ ★ 바꾸기
async function toggleFavorite(type, id) {
  if (!currentUid) {
    const page = location.pathname.split('/').pop() || 'index.html';
    location.href = 'login.html?next=' + encodeURIComponent(page);
    return;
  }

  const key = makeKey(type, id);
  const ref = doc(db, 'users', currentUid, 'favorites', key);

  if (favKeys.has(key)) {
    favKeys.delete(key);
    refreshButtons();
    try {
      await deleteDoc(ref);
    } catch (error) {
      console.error(error);
      favKeys.add(key);
      refreshButtons();
      alert('즐겨찾기 삭제에 실패했어요. 잠시 후 다시 시도해 주세요.');
    }
  } else {
    favKeys.add(key);
    refreshButtons();
    try {
      await setDoc(ref, { type: type, id: id, savedAt: serverTimestamp() });
    } catch (error) {
      console.error(error);
      favKeys.delete(key);
      refreshButtons();
      alert('즐겨찾기 저장에 실패했어요. 잠시 후 다시 시도해 주세요.');
    }
  }
}

// 화면의 모든 ☆ 버튼 상태 맞추기
function refreshButtons() {
  document.querySelectorAll('.fav-btn').forEach(function (btn) {
    const on = favKeys.has(btn.dataset.key);
    btn.classList.toggle('active', on);
    btn.textContent = on ? '★' : '☆';
    btn.title = on ? '즐겨찾기 해제' : '즐겨찾기에 저장';
  });
}

// 카드에 붙일 ☆ 버튼 만들기 (finder.js, video.js에서 사용)
function makeFavButton(type, id) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fav-btn';
  btn.dataset.key = makeKey(type, id);

  const on = favKeys.has(btn.dataset.key);
  btn.classList.toggle('active', on);
  btn.textContent = on ? '★' : '☆';
  btn.title = on ? '즐겨찾기 해제' : '즐겨찾기에 저장';

  btn.addEventListener('click', function (event) {
    event.preventDefault();     // 카드 링크로 이동하지 않게
    event.stopPropagation();
    toggleFavorite(type, id);
  });
  return btn;
}

window.makeFavButton = makeFavButton;