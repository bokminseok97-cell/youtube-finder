// ===== 유튜브 파인더 공통 검색 엔진 =====
const SETTINGS = window.PAGE || {};
const SUFFIX = SETTINGS.suffix || '';
const MOODS = SETTINGS.moods || {};
const SHOW_EMAIL = SETTINGS.showEmail === true;
const VIDEO_LABEL = SETTINGS.videoLabel || '영상 수';
const AVG_LABEL = SETTINGS.avgLabel || '평균 조회수';
const EXPANSIONS = SETTINGS.expansions || [' 리뷰', ' 추천', ' 후기'];
const CHECK_TOPIC = SETTINGS.checkTopic === true;
const ALLOW_BROADCASTERS = SETTINGS.allowBroadcasters === true;
const EXTRA_BLOCK_WORDS = SETTINGS.blockWords || [];

// ===== 공통 설정 =====
const SHOW_COUNT = 50;          // 로그인 사용자: 한 번에 보여줄 채널 수
const GUEST_COUNT = 10;         // 비로그인 사용자: 보여줄 채널 수
const MIN_SUBSCRIBERS = 10000;
const MAX_PAGES = 2;
const KOREA_ONLY = true;
const MIN_SCORE = 3;
const FALLBACK_SCORE = 2;
const RECENT_VIDEO_COUNT = 20;

const NEWS_WORDS = ['뉴스', 'news', '일보', '신문', 'ytn', '기자'];
const BROADCAST_WORDS = ['kbs', 'mbc', 'sbs', 'jtbc', 'tvn', 'mbn', 'tv조선', '채널a', 'obs'];
const GENERIC_WORDS = ['건강', '리뷰', '추천', '후기', '방법', '강의', '강좌', '브이로그', '유튜버',
  '유튜브', '채널', '영상', '정보', '꿀팁', '기초', '일상', '모음', '효능', '먹방'];

// 비슷한 말 사전 (자유롭게 추가해도 돼요. 소문자로 적기)
const SYNONYMS = {
  '건강기능식품': ['건기식', '영양제', '건강식품', '보충제', '비타민', '유산균', '오메가3', '루테인', '콜라겐'],
  '영양제': ['건기식', '건강기능식품', '비타민', '유산균', '보충제'],
  '전립선': ['비뇨', '전립선비대', '소변', '남성건강'],
  '다이어트': ['체중', '살빼', '감량', '식단'],
  '과일즙': ['착즙', '주스', '과일주스', '즙'],
  '홈트': ['홈트레이닝', '운동', '스트레칭'],
  '엑셀': ['excel', '스프레드시트', '함수'],
  '파이썬': ['python', '코딩']
};

const SIZE_RANGES = {
  all: [MIN_SUBSCRIBERS, Infinity],
  small: [10000, 100000],
  mid: [100000, 1000000],
  big: [1000000, Infinity]
};

// ===== 화면 요소 =====
const form = document.querySelector('#search-form');
const input = document.querySelector('#search');
const list = document.querySelector('#channel-list');
const statusText = document.querySelector('#status');
const countText = document.querySelector('#count');
const resultBar = document.querySelector('.result-bar');
const moodButtons = document.querySelectorAll('.mood-btn');
const randomButton = document.querySelector('#random-btn');
const sizeButtons = document.querySelectorAll('.size-btn');
const sortSelect = document.querySelector('#sort');
const rerollButtons = document.querySelectorAll('.reroll-btn');
const exportButton = document.querySelector('.export-btn');

// ===== 상태 =====
let pool = [];
let hitInfo = new Map();
let plan = [];
let currentTopic = '';
let topicTokens = [];
let coreTokens = [];
let currentSize = 'all';
let offset = 0;
let hasSearched = false;
let isLoading = false;
let renderId = 0;

// ===== 로그인 상태 =====
function isLoggedIn() {
  return !!window.currentUser;
}

function currentLimit() {
  return isLoggedIn() ? SHOW_COUNT : GUEST_COUNT;
}

// 로그인 상태가 바뀌면 결과 다시 그리기 (로그인하면 더 불러오기)
window.addEventListener('authchange', async function () {
  if (!hasSearched || isLoading) return;
  if (isLoggedIn() && eligibleCount() < SHOW_COUNT && canLoadMore()) {
    isLoading = true;
    try {
      await fillTo(SHOW_COUNT);
    } catch (error) {
      console.error(error);
    } finally {
      isLoading = false;
    }
  }
  offset = 0;
  render();
});

// ===== 버튼 연결 =====
form.addEventListener('submit', function (event) {
  event.preventDefault();
  const keyword = input.value.trim();
  if (keyword) {
    selectMood(null);
    runSearch(keyword);
  }
});

moodButtons.forEach(function (button) {
  button.addEventListener('click', function () {
    if (isLoading) return;
    selectMood(button);
    runSearch(pickRandom(MOODS[button.dataset.mood]));
  });
});

if (randomButton) {
  randomButton.addEventListener('click', function () {
    if (isLoading) return;
    selectMood(randomButton);
    runSearch(pickRandom(Object.values(MOODS).flat()));
  });
}

function selectMood(selectedButton) {
  moodButtons.forEach(function (b) { b.classList.remove('selected'); });
  if (randomButton) randomButton.classList.remove('selected');
  if (selectedButton) selectedButton.classList.add('selected');
}

sizeButtons.forEach(function (button) {
  button.addEventListener('click', async function () {
    sizeButtons.forEach(function (b) { b.classList.remove('active'); });
    button.classList.add('active');
    currentSize = button.dataset.size;
    offset = 0;

    if (hasSearched && !isLoading && eligibleCount() < currentLimit() && canLoadMore()) {
      isLoading = true;
      try {
        await fillTo(currentLimit());
      } catch (error) {
        console.error(error);
      } finally {
        isLoading = false;
      }
    }
    render();
  });
});

sortSelect.addEventListener('change', function () {
  offset = 0;
  render();
});

rerollButtons.forEach(function (button) {
  button.addEventListener('click', reroll);
});

if (exportButton) {
  exportButton.addEventListener('click', exportCsv);
}

// ===== 새로 검색 =====
async function runSearch(keyword) {
  if (isLoading) return;

  input.value = keyword;
  currentTopic = keyword;
  topicTokens = makeTokens(keyword);
  coreTokens = makeCoreTokens(topicTokens);
  pool = [];
  hitInfo = new Map();
  plan = buildPlan(keyword);
  offset = 0;
  hasSearched = false;
  list.innerHTML = '';
  countText.textContent = '';
  setActionsVisible(false);
  showStatus('유튜브에서 "' + keyword + '" 채널을 찾는 중이에요...');

  isLoading = true;
  try {
    await fillTo(currentLimit());
    hasSearched = true;
    render();
  } catch (error) {
    console.error(error);
    if (/quota/i.test(error.message)) {
      showStatus('오늘 유튜브 검색 한도를 다 썼어요. 매일 오후 5시(한국 시간)에 다시 쓸 수 있어요.');
    } else {
      showStatus('검색 중 문제가 생겼어요: ' + error.message);
    }
  } finally {
    isLoading = false;
  }
}

// ===== 다른 채널 보기 (로그인 사용자만) =====
async function reroll() {
  if (isLoading || !hasSearched || !isLoggedIn()) return;
  offset += SHOW_COUNT;

  isLoading = true;
  try {
    if (sortedResult().length < offset + SHOW_COUNT && canLoadMore()) {
      await fillTo(offset + SHOW_COUNT);
    }
  } catch (error) {
    console.error(error);
  } finally {
    isLoading = false;
  }

  if (offset >= sortedResult().length) {
    offset = 0;
    reshuffle();
  }

  render();
  resultBar.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ===== 검색 계획 =====
function buildPlan(keyword) {
  const baseQuery = keyword + SUFFIX;
  const steps = [
    { q: baseQuery, type: 'channel', token: null, pages: 0, limit: MAX_PAGES, done: false, base: true },
    { q: baseQuery, type: 'video', token: null, pages: 0, limit: MAX_PAGES, done: false, base: true }
  ];
  EXPANSIONS.forEach(function (extra) {
    steps.push({ q: keyword + extra, type: 'video', token: null, pages: 0, limit: 1, done: false, base: false });
  });
  return steps;
}

function canLoadMore() {
  return plan.some(function (step) { return !step.done; });
}

async function fillTo(needed) {
  while (eligibleCount() < needed && canLoadMore()) {
    showStatus('채널을 모으는 중이에요... (지금까지 ' + eligibleCount() + '개)');
    await loadMore();
  }
}

function eligibleCount() {
  return pool.filter(function (c) { return matchesSize(c) && score(c) >= FALLBACK_SCORE; }).length;
}

function strictCount() {
  return pool.filter(function (c) { return matchesSize(c) && score(c) >= MIN_SCORE; }).length;
}

async function loadMore() {
  const baseSteps = plan.filter(function (s) { return s.base && !s.done; });
  const batch = baseSteps.length > 0
    ? baseSteps
    : plan.filter(function (s) { return !s.done; }).slice(0, 1);
  if (batch.length === 0) return;

  const results = await Promise.all(batch.map(runStep));

  results.forEach(function (r) {
    r.ids.forEach(function (id) {
      if (r.type === 'channel') getHit(id).channel = true;
      else getHit(id).videos++;
    });
  });

  const existingIds = new Set(pool.map(function (c) { return c.id; }));
  const ids = [];
  const maxLength = Math.max.apply(null, results.map(function (r) { return r.ids.length; }));
  for (let i = 0; i < maxLength; i++) {
    results.forEach(function (r) {
      const id = r.ids[i];
      if (id && !existingIds.has(id) && !ids.includes(id)) ids.push(id);
    });
  }
  if (ids.length === 0) return;

  const items = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const channelParams = new URLSearchParams({
      part: 'snippet,statistics,contentDetails',
      id: chunk.join(','),
      key: API_KEY
    });
    const channelData = await fetchJson('https://www.googleapis.com/youtube/v3/channels?' + channelParams);
    (channelData.items || []).forEach(function (item) { items.push(item); });
  }

  let newChannels = items
    .map(toChannelData)
    .filter(function (c) {
      if (c.subscribers === null || c.subscribers < MIN_SUBSCRIBERS) return false;
      if (KOREA_ONLY && !c.korean) return false;
      if (isBlocked(c)) return false;
      return true;
    });

  if (CHECK_TOPIC && newChannels.length > 0) {
    showStatus('채널 내용을 확인하는 중이에요... (' + newChannels.length + '개)');
    await analyzeChannels(newChannels);
    newChannels = newChannels.filter(passesTopic);
  }

  newChannels.sort(function (a, b) { return ids.indexOf(a.id) - ids.indexOf(b.id); });
  const base = pool.length;
  newChannels.forEach(function (c, i) { c.rank = base + i; });
  shuffle(newChannels).forEach(function (c, i) { c.order = base + i; });
  newChannels.forEach(function (c) { pool.push(c); });
}

async function runStep(step) {
  const params = {
    part: 'snippet',
    type: step.type,
    q: step.q,
    maxResults: '50',
    regionCode: 'KR',
    relevanceLanguage: 'ko',
    key: API_KEY
  };
  if (step.type === 'video') params.order = 'viewCount';
  if (step.token) params.pageToken = step.token;

  const data = await fetchJson('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams(params));
  step.pages++;
  step.token = data.nextPageToken || null;
  if (!step.token || step.pages >= step.limit) step.done = true;

  const ids = (data.items || []).map(function (item) {
    return step.type === 'channel' ? item.id.channelId : item.snippet.channelId;
  });
  return { type: step.type, ids: ids };
}

async function fetchJson(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) {
    throw new Error((data.error && data.error.message) || response.status);
  }
  return data;
}

function toChannelData(channel) {
  const info = channel.snippet;
  const stats = channel.statistics;
  const views = Number(stats.viewCount) || 0;
  const videos = Number(stats.videoCount) || 0;
  const description = info.description || '';
  const emailMatch = description.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  const uploads = channel.contentDetails && channel.contentDetails.relatedPlaylists
    ? channel.contentDetails.relatedPlaylists.uploads
    : null;

  return {
    id: channel.id,
    rank: 0,
    order: 0,
    title: info.title,
    titleLower: info.title.toLowerCase(),
    descLower: description.toLowerCase(),
    handle: info.customUrl || '유튜브 채널',
    thumbnail: info.thumbnails.default.url,
    description: description || '채널 소개가 없어요.',
    subscribers: stats.hiddenSubscriberCount ? null : Number(stats.subscriberCount),
    videos: videos,
    avgViews: videos > 0 ? Math.round(views / videos) : 0,
    email: emailMatch ? emailMatch[0] : null,
    korean: isKoreanChannel(info),
    uploadsId: uploads,
    lastUpload: undefined,
    topicHits: undefined,
    recentCount: 0
  };
}

function isKoreanChannel(info) {
  if (info.country) return info.country === 'KR';
  return /[가-힣]/.test(info.title + ' ' + (info.description || ''));
}

// ===== 뉴스·방송사 제외 =====
function isBlocked(c) {
  const text = (c.title + ' ' + c.handle).toLowerCase().replace(/\s/g, '');
  let words = NEWS_WORDS.concat(EXTRA_BLOCK_WORDS);
  if (!ALLOW_BROADCASTERS) words = words.concat(BROADCAST_WORDS);
  return words.some(function (w) { return text.includes(w.toLowerCase().replace(/\s/g, '')); });
}

// ===== 주제 일관성 검사 =====
async function analyzeChannels(channels) {
  for (let i = 0; i < channels.length; i += 10) {
    await Promise.all(channels.slice(i, i + 10).map(fetchRecentVideos));
  }
}

async function fetchRecentVideos(c) {
  if (!c.uploadsId) {
    c.topicHits = null;
    c.lastUpload = null;
    return;
  }
  try {
    const params = new URLSearchParams({
      part: 'snippet,contentDetails',
      playlistId: c.uploadsId,
      maxResults: String(RECENT_VIDEO_COUNT),
      key: API_KEY
    });
    const data = await fetchJson('https://www.googleapis.com/youtube/v3/playlistItems?' + params);
    const items = data.items || [];
    const titles = items.map(function (item) { return item.snippet.title.toLowerCase(); });

    c.recentCount = titles.length;
    c.topicHits = titles.filter(function (t) {
      return coreTokens.some(function (k) { return t.includes(k); });
    }).length;
    c.lastUpload = items[0] ? (items[0].contentDetails.videoPublishedAt || null) : null;
  } catch (error) {
    c.topicHits = null;
    c.lastUpload = null;
  }
}

function passesTopic(c) {
  if (c.topicHits === null || c.topicHits === undefined) return true;
  if (c.topicHits > 0) return true;
  const hit = hitInfo.get(c.id);
  if (hit && hit.channel) return true;
  return coreTokens.some(function (k) {
    return c.titleLower.includes(k) || c.descLower.includes(k);
  });
}

// ===== 적합도 =====
function makeTokens(text) {
  const tokens = text.toLowerCase().split(/\s+/).filter(function (t) { return t.length >= 2; });
  return tokens.length > 0 ? tokens : [text.toLowerCase()];
}

function makeCoreTokens(tokens) {
  let core = tokens.filter(function (t) { return !GENERIC_WORDS.includes(t); });
  if (core.length === 0) core = tokens;
  const expanded = core.slice();
  core.forEach(function (t) {
    Object.keys(SYNONYMS).forEach(function (key) {
      if (t.includes(key)) {
        SYNONYMS[key].forEach(function (s) {
          if (!expanded.includes(s)) expanded.push(s);
        });
      }
    });
  });
  return expanded;
}

function getHit(id) {
  if (!hitInfo.has(id)) hitInfo.set(id, { channel: false, videos: 0 });
  return hitInfo.get(id);
}

function score(c) {
  const hit = hitInfo.get(c.id) || { channel: false, videos: 0 };
  let s = 0;
  topicTokens.forEach(function (t) {
    if (c.titleLower.includes(t)) s += 3;
    else if (c.descLower.includes(t)) s += 1;
  });
  if (hit.channel) s += 3;
  s += Math.min(hit.videos, 3) * 2;
  if (typeof c.topicHits === 'number') s += Math.min(c.topicHits, 5);
  return s;
}

function reshuffle() {
  shuffle(pool).forEach(function (c, i) { c.order = i; });
}

function matchesSize(c) {
  const range = SIZE_RANGES[currentSize];
  return c.subscribers >= range[0] && c.subscribers < range[1];
}

function sortedResult() {
  const sortBy = sortSelect.value;
  const threshold = strictCount() >= currentLimit() ? MIN_SCORE : FALLBACK_SCORE;
  return pool
    .filter(function (c) { return matchesSize(c) && score(c) >= threshold; })
    .sort(function (a, b) {
      if (sortBy === 'random') return a.order - b.order;
      if (sortBy === 'subscribers') return b.subscribers - a.subscribers;
      if (sortBy === 'videos') return b.videos - a.videos;
      if (sortBy === 'avgViews') return b.avgViews - a.avgViews;
      return (score(b) - score(a)) || (a.rank - b.rank);
    });
}

// ===== 화면 그리기 =====
function render() {
  if (!hasSearched) return;
  list.innerHTML = '';
  const myRender = ++renderId;
  const loggedIn = isLoggedIn();

  if (pool.length === 0) {
    countText.textContent = '';
    setActionsVisible(false);
    showStatus('조건에 맞는 채널을 찾지 못했어요. 다른 검색어를 입력해 보세요.');
    return;
  }

  const result = sortedResult();
  if (result.length === 0) {
    countText.textContent = '🎯 ' + currentTopic;
    setActionsVisible(false);
    showStatus('이 조건에 맞는 채널이 없어요. 다른 구독자 규모를 선택해 보세요.');
    return;
  }

  if (!loggedIn || offset >= result.length) offset = 0;
  const shown = result.slice(offset, offset + currentLimit());

  hideStatus();
  if (loggedIn) {
    countText.textContent = '🎯 ' + currentTopic + ' · 후보 ' + result.length + '개 중 ' +
      (offset + 1) + '~' + (offset + shown.length) + '번째';
  } else {
    countText.textContent = '🎯 ' + currentTopic + ' · 미리보기 ' + shown.length + '개';
  }
  setActionsVisible(loggedIn);

  shown.forEach(function (c) {
    list.appendChild(createCard(c));
  });

  if (!loggedIn) {
    list.appendChild(createLoginCta('로그인하면 한 번에 최대 50개까지 보고, 다른 채널 보기와 엑셀 내려받기도 쓸 수 있어요.'));
  }

  loadLastUploads(shown).then(function () {
    if (myRender === renderId) refreshUploadLabels();
  });
}

// 비로그인 안내 박스
function createLoginCta(description) {
  const page = location.pathname.split('/').pop() || 'index.html';
  const next = encodeURIComponent(page);
  const box = document.createElement('div');
  box.className = 'login-cta';
  box.innerHTML = `
    <p class="cta-title">🔒 로그인하시면 더 많은 검색결과를 볼 수 있어요!</p>
    <p class="cta-desc"></p>
    <div class="cta-buttons">
      <a class="nav-link" href="login.html?next=${next}">로그인</a>
      <a class="nav-btn" href="login.html?mode=signup&next=${next}">무료 회원가입</a>
    </div>
  `;
  box.querySelector('.cta-desc').textContent = '회원가입은 무료예요. ' + description;
  return box;
}

function createCard(c) {
  const card = document.createElement('a');
  card.className = 'channel';
  card.dataset.id = c.id;
  card.href = 'https://www.youtube.com/channel/' + c.id;
  card.target = '_blank';
  card.rel = 'noopener';

  card.innerHTML = `
    <div class="channel-top">
      <img class="avatar-img" alt="">
      <div>
        <h2></h2>
        <span class="tag"></span>
      </div>
    </div>
    <ul class="stats">
      <li><strong class="subs"></strong><span>구독자</span></li>
      <li><strong class="videos"></strong><span>${VIDEO_LABEL}</span></li>
      <li><strong class="avg"></strong><span>${AVG_LABEL}</span></li>
    </ul>
    <p class="desc"></p>
    <p class="upload"></p>
  `;

  card.querySelector('.avatar-img').src = c.thumbnail;
  card.querySelector('h2').textContent = c.title;
  card.querySelector('.tag').textContent = c.handle;
  card.querySelector('.subs').textContent = formatNumber(c.subscribers);
  card.querySelector('.videos').textContent = formatNumber(c.videos) + '개';
  card.querySelector('.avg').textContent = formatNumber(c.avgViews);
  card.querySelector('.desc').textContent = c.description;
  setUploadText(card.querySelector('.upload'), c);

  if (CHECK_TOPIC && typeof c.topicHits === 'number' && c.recentCount > 0) {
    const fit = document.createElement('p');
    fit.className = 'fit';
    fit.textContent = '📌 최근 영상 ' + c.recentCount + '개 중 ' + c.topicHits + '개 관련';
    if (c.topicHits >= Math.ceil(c.recentCount / 4)) fit.classList.add('high');
    card.appendChild(fit);
  }

  if (SHOW_EMAIL) {
    const contact = document.createElement('p');
    contact.className = 'contact';
    if (c.email) {
      contact.textContent = '📧 ' + c.email;
    } else {
      contact.textContent = '📧 소개란에 이메일 없음';
      contact.classList.add('none');
    }
    card.appendChild(contact);
  }
if (window.makeFavButton) card.appendChild(window.makeFavButton('channel', c.id));
  return card;
}

// ===== 최근 업로드 날짜 =====
async function loadLastUploads(channels) {
  const targets = channels.filter(function (c) { return c.lastUpload === undefined; });
  for (let i = 0; i < targets.length; i += 10) {
    await Promise.all(targets.slice(i, i + 10).map(fetchLastUpload));
  }
}

async function fetchLastUpload(c) {
  if (!c.uploadsId) {
    c.lastUpload = null;
    return;
  }
  try {
    const params = new URLSearchParams({
      part: 'contentDetails',
      playlistId: c.uploadsId,
      maxResults: '1',
      key: API_KEY
    });
    const data = await fetchJson('https://www.googleapis.com/youtube/v3/playlistItems?' + params);
    const item = data.items && data.items[0];
    c.lastUpload = item ? (item.contentDetails.videoPublishedAt || null) : null;
  } catch (error) {
    c.lastUpload = null;
  }
}

function setUploadText(el, c) {
  el.classList.remove('fresh', 'stale');
  if (c.lastUpload === undefined) {
    el.textContent = '🕒 최근 업로드 확인 중...';
  } else if (c.lastUpload === null) {
    el.textContent = '🕒 최근 업로드 정보 없음';
  } else {
    const days = daysSince(c.lastUpload);
    el.textContent = '🕒 최근 업로드: ' + formatAgo(days);
    if (days <= 30) el.classList.add('fresh');
    else if (days > 180) el.classList.add('stale');
  }
}

function refreshUploadLabels() {
  list.querySelectorAll('.channel').forEach(function (card) {
    const c = pool.find(function (p) { return p.id === card.dataset.id; });
    const el = card.querySelector('.upload');
    if (c && el) setUploadText(el, c);
  });
}

function daysSince(dateString) {
  return Math.floor((Date.now() - new Date(dateString).getTime()) / 86400000);
}

function formatAgo(days) {
  if (days <= 0) return '오늘';
  if (days < 7) return days + '일 전';
  if (days < 30) return Math.floor(days / 7) + '주 전';
  if (days < 365) return Math.floor(days / 30) + '개월 전';
  return Math.floor(days / 365) + '년 전';
}

// ===== 엑셀(CSV) 내려받기 (로그인 사용자만) =====
async function exportCsv() {
  if (!hasSearched || isLoading || !isLoggedIn()) return;
  const result = sortedResult();
  if (result.length === 0) return;

  isLoading = true;
  showStatus('엑셀 파일을 만드는 중이에요... (채널 ' + result.length + '개)');
  try {
    await loadLastUploads(result);
  } finally {
    isLoading = false;
  }

  const rows = [['채널명', '핸들', '구독자', '영상 수', '평균 조회수', '최근 업로드',
    '최근 영상 중 관련 수', '이메일', '채널 링크', '소개']];
  result.forEach(function (c) {
    rows.push([
      c.title,
      c.handle,
      c.subscribers,
      c.videos,
      c.avgViews,
      c.lastUpload ? c.lastUpload.slice(0, 10) : '',
      typeof c.topicHits === 'number' ? c.topicHits + '/' + c.recentCount : '',
      c.email || '',
      'https://www.youtube.com/channel/' + c.id,
      c.description.replace(/\s+/g, ' ').slice(0, 200)
    ]);
  });

  const csv = rows.map(function (row) { return row.map(csvCell).join(','); }).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const today = new Date().toISOString().slice(0, 10);
  const safeTopic = currentTopic.replace(/[\\/:*?"<>|]/g, '');

  const link = document.createElement('a');
  link.href = url;
  link.download = '유튜브파인더_' + safeTopic + '_' + today + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  hideStatus();
  refreshUploadLabels();
}

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

// ===== 도우미 함수 =====
function pickRandom(array) {
  return array[Math.floor(Math.random() * array.length)];
}

function shuffle(array) {
  const copy = array.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatNumber(value) {
  const n = Number(value);
  if (n >= 100000000) {
    return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억';
  }
  if (n >= 10000) {
    const man = n / 10000;
    if (man >= 100) return Math.round(man).toLocaleString() + '만';
    return man.toFixed(1).replace(/\.0$/, '') + '만';
  }
  return n.toLocaleString();
}

function showStatus(message) {
  statusText.textContent = message;
  statusText.style.display = 'block';
}

function hideStatus() {
  statusText.style.display = 'none';
}

function setActionsVisible(visible) {
  rerollButtons.forEach(function (b) { b.hidden = !visible; });
  if (exportButton) exportButton.hidden = !visible;
}
