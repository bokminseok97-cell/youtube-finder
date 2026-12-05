// ===== 마이페이지 =====
import {
  onAuthStateChanged,
  updateProfile,
  deleteUser,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  collection,
  getDocs,
  doc,
  deleteDoc,
  writeBatch,
  query,
  orderBy
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { auth, db } from './firebase-init.js';

const nameText = document.querySelector('#profile-name');
const emailText = document.querySelector('#profile-email');
const joinedText = document.querySelector('#profile-joined');
const providerText = document.querySelector('#profile-provider');
const nicknameInput = document.querySelector('#nickname-input');
const nicknameButton = document.querySelector('#nickname-save');
const profileMessage = document.querySelector('#profile-message');
const tabs = document.querySelectorAll('.fav-tab');
const favList = document.querySelector('#fav-list');
const favStatus = document.querySelector('#fav-status');
const channelCount = document.querySelector('#channel-count');
const videoCount = document.querySelector('#video-count');
const deleteButton = document.querySelector('#delete-account');
const reloginButton = document.querySelector('#relogin-btn');
const deleteMessage = document.querySelector('#delete-message');

let favorites = { channel: [], video: [] };
let currentTab = 'channel';
let deleting = false;

// ===== 로그인 확인 =====
onAuthStateChanged(auth, async function (user) {
  if (!user) {
    if (!deleting) location.href = 'login.html?next=mypage.html';
    return;
  }
  showProfile(user);
  await loadFavorites(user);
});

// ===== 내 정보 =====
function showProfile(user) {
  const name = user.displayName || user.email.split('@')[0];
  nameText.textContent = name + ' 님';
  emailText.textContent = user.email;
  joinedText.textContent = formatDate(user.metadata.creationTime);
  providerText.textContent = user.providerData.some(function (p) { return p.providerId === 'google.com'; })
    ? '구글 계정' : '이메일';
  nicknameInput.value = user.displayName || '';
}

nicknameButton.addEventListener('click', async function () {
  const nickname = nicknameInput.value.trim();
  if (!nickname) return showMessage(profileMessage, '새 닉네임을 입력해 주세요.');
  try {
    await updateProfile(auth.currentUser, { displayName: nickname });
    nameText.textContent = nickname + ' 님';
    const navUser = document.querySelector('.nav-user');
    if (navUser) navUser.textContent = '👤 ' + nickname + ' 님';
    showMessage(profileMessage, '닉네임을 바꿨어요.', 'success');
  } catch (error) {
    console.error(error);
    showMessage(profileMessage, '닉네임 변경에 실패했어요. 잠시 후 다시 시도해 주세요.');
  }
});

// ===== 즐겨찾기 =====
tabs.forEach(function (tab) {
  tab.addEventListener('click', function () {
    tabs.forEach(function (t) { t.classList.remove('active'); });
    tab.classList.add('active');
    currentTab = tab.dataset.tab;
    renderList();
  });
});

async function loadFavorites(user) {
  showStatus('즐겨찾기를 불러오는 중이에요...');
  try {
    const q = query(collection(db, 'users', user.uid, 'favorites'), orderBy('savedAt', 'desc'));
    const snap = await getDocs(q);
    const items = snap.docs.map(function (d) {
      const data = d.data();
      return { key: d.id, type: data.type, id: data.id, savedAt: data.savedAt };
    });

    const channelItems = items.filter(function (i) { return i.type === 'channel'; });
    const videoItems = items.filter(function (i) { return i.type === 'video'; });

    // 유튜브에서 최신 정보 가져오기
    const channelDetails = await fetchDetails('channels', 'snippet,statistics', channelItems.map(function (i) { return i.id; }));
    const videoDetails = await fetchDetails('videos', 'snippet,statistics', videoItems.map(function (i) { return i.id; }));

    favorites.channel = channelItems.map(function (i) { return Object.assign(i, { detail: channelDetails.get(i.id) }); });
    favorites.video = videoItems.map(function (i) { return Object.assign(i, { detail: videoDetails.get(i.id) }); });

    updateCounts();
    renderList();
  } catch (error) {
    console.error(error);
    showStatus('즐겨찾기를 불러오지 못했어요: ' + error.message);
  }
}

async function fetchDetails(endpoint, part, ids) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const params = new URLSearchParams({ part: part, id: chunk.join(','), key: API_KEY });
    const response = await fetch('https://www.googleapis.com/youtube/v3/' + endpoint + '?' + params);
    const data = await response.json();
    if (!response.ok) throw new Error((data.error && data.error.message) || response.status);
    (data.items || []).forEach(function (item) { map.set(item.id, item); });
  }
  return map;
}

function updateCounts() {
  channelCount.textContent = favorites.channel.length;
  videoCount.textContent = favorites.video.length;
}

function renderList() {
  favList.innerHTML = '';
  const items = favorites[currentTab];

  if (items.length === 0) {
    showStatus(currentTab === 'channel'
      ? '아직 즐겨찾기한 채널이 없어요. 채널 카드의 ☆를 눌러 저장해 보세요.'
      : '아직 즐겨찾기한 영상이 없어요. 영상 카드의 ☆를 눌러 저장해 보세요.');
    return;
  }
  hideStatus();
  items.forEach(function (item) {
    favList.appendChild(createItem(item));
  });
}

function createItem(item) {
  const box = document.createElement('div');
  box.className = 'fav-item';

  box.innerHTML = `
    <a class="fav-link" target="_blank" rel="noopener">
      <img class="fav-image" alt="">
      <div class="fav-text">
        <p class="fav-title"></p>
        <p class="fav-sub"></p>
        <p class="fav-meta"></p>
      </div>
    </a>
    <button type="button" class="fav-remove">삭제</button>
  `;

  const link = box.querySelector('.fav-link');
  const img = box.querySelector('.fav-image');
  const title = box.querySelector('.fav-title');
  const sub = box.querySelector('.fav-sub');
  const meta = box.querySelector('.fav-meta');
  const saved = item.savedAt && item.savedAt.toDate ? formatDate(item.savedAt.toDate()) + ' 저장' : '';
  const d = item.detail;

  if (!d) {
    img.remove();
    title.textContent = '삭제되었거나 비공개된 항목이에요';
    sub.textContent = '유튜브에서 더 이상 볼 수 없어요.';
    meta.textContent = saved;
  } else if (item.type === 'channel') {
    link.href = 'https://www.youtube.com/channel/' + item.id;
    img.src = d.snippet.thumbnails.default.url;
    img.classList.add('round');
    title.textContent = d.snippet.title;
    sub.textContent = d.snippet.customUrl || '유튜브 채널';
    const subs = d.statistics.hiddenSubscriberCount ? '비공개' : formatNumber(d.statistics.subscriberCount);
    meta.textContent = '구독자 ' + subs + ' · 영상 ' + formatNumber(d.statistics.videoCount) + '개 · ' + saved;
  } else {
    link.href = 'https://www.youtube.com/watch?v=' + item.id;
    const thumbs = d.snippet.thumbnails;
    img.src = (thumbs.medium || thumbs.default).url;
    img.classList.add('wide');
    title.textContent = d.snippet.title;
    sub.textContent = d.snippet.channelTitle;
    meta.textContent = '조회수 ' + formatNumber(d.statistics.viewCount) + ' · ' +
      formatDate(d.snippet.publishedAt) + ' 업로드 · ' + saved;
  }

  box.querySelector('.fav-remove').addEventListener('click', async function () {
    try {
      await deleteDoc(doc(db, 'users', auth.currentUser.uid, 'favorites', item.key));
      favorites[item.type] = favorites[item.type].filter(function (f) { return f.key !== item.key; });
      updateCounts();
      renderList();
    } catch (error) {
      console.error(error);
      alert('삭제에 실패했어요. 잠시 후 다시 시도해 주세요.');
    }
  });

  return box;
}

// ===== 회원 탈퇴 =====
deleteButton.addEventListener('click', async function () {
  const user = auth.currentUser;
  if (!user) return;

  // 보안: 로그인한 지 5분이 넘었으면 다시 로그인 필요
  const lastLogin = new Date(user.metadata.lastSignInTime).getTime();
  if (Date.now() - lastLogin > 5 * 60 * 1000) {
    showMessage(deleteMessage, '보안을 위해 다시 로그인한 뒤, 5분 안에 탈퇴해 주세요.');
    reloginButton.hidden = false;
    return;
  }

  const ok = confirm('정말 탈퇴할까요?\n즐겨찾기를 포함한 모든 기록이 삭제되고 되돌릴 수 없어요.');
  if (!ok) return;

  deleting = true;
  deleteButton.disabled = true;
  showMessage(deleteMessage, '탈퇴 처리 중이에요...', 'info');

  try {
    // 1) 내 즐겨찾기 전부 삭제
    const snap = await getDocs(collection(db, 'users', user.uid, 'favorites'));
    const batch = writeBatch(db);
    snap.forEach(function (d) { batch.delete(d.ref); });
    await batch.commit();

    // 2) 계정 삭제
    await deleteUser(user);
    alert('탈퇴가 완료됐어요. 그동안 이용해 주셔서 감사합니다.');
    location.href = 'index.html';
  } catch (error) {
    console.error(error);
    deleting = false;
    deleteButton.disabled = false;
    if (error.code === 'auth/requires-recent-login') {
      showMessage(deleteMessage, '보안을 위해 다시 로그인한 뒤 탈퇴해 주세요.');
      reloginButton.hidden = false;
    } else {
      showMessage(deleteMessage, '탈퇴 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.');
    }
  }
});

reloginButton.addEventListener('click', async function () {
  await signOut(auth);   // 로그아웃되면 자동으로 로그인 페이지로 이동
});

// ===== 도우미 =====
function showStatus(text) {
  favStatus.textContent = text;
  favStatus.style.display = 'block';
}

function hideStatus() {
  favStatus.style.display = 'none';
}

function showMessage(el, text, type) {
  el.textContent = text;
  el.className = 'auth-message' + (type ? ' ' + type : '');
}

function formatDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
}

function formatNumber(value) {
  const n = Number(value);
  if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억';
  if (n >= 10000) {
    const man = n / 10000;
    if (man >= 100) return Math.round(man).toLocaleString() + '만';
    return man.toFixed(1).replace(/\.0$/, '') + '만';
  }
  return n.toLocaleString();
}