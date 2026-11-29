// ===== 유튜브 파인더 공통 검색 엔진 =====
// 각 페이지의 window.PAGE 설정을 읽어서 동작해요.
const SETTINGS = window.PAGE || {};
const SUFFIX = SETTINGS.suffix || '';
const MOODS = SETTINGS.moods || {};
const SHOW_EMAIL = SETTINGS.showEmail === true;
const VIDEO_LABEL = SETTINGS.videoLabel || '영상 수';
const AVG_LABEL = SETTINGS.avgLabel || '평균 조회수';

// ===== 공통 설정 (숫자만 바꿔서 조절할 수 있어요) =====
const SHOW_COUNT = 20;          // 한 번에 보여줄 채널 수
const MIN_SUBSCRIBERS = 10000;  // 최소 구독자 수
const MAX_PAGES = 2;            // 검색어 하나당 불러올 최대 횟수 (1번 = 채널 50 + 인기 영상 50)
const KOREA_ONLY = true;        // 한국 채널만 (false로 바꾸면 전체)
const MIN_SCORE = 3;            // 적합도 최소 점수 (높일수록 엄격, 낮출수록 많이 나옴)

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
let pool = [];                 // 후보 채널 (1만 이상 + 한국)
let hitInfo = new Map();       // 채널별 검색 적중 정보 (적합도 계산용)
let channelPageToken = null;
let videoPageToken = null;
let pagesLoaded = 0;
let currentTopic = '';
let currentQuery = '';
let topicTokens = [];
let currentSize = 'all';
let offset = 0;
let hasSearched = false;
let isLoading = false;
let renderId = 0;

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

    if (hasSearched && !isLoading && sortedResult().length < SHOW_COUNT && canLoadMore()) {
      isLoading = true;
      showStatus('이 규모의 채널을 더 찾는 중이에요...');
      try {
        await fillTo(SHOW_COUNT);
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
  currentQuery = keyword + SUFFIX;
  topicTokens = makeTokens(keyword);
  pool = [];
  hitInfo = new Map();
  channelPageToken = null;
  videoPageToken = null;
  pagesLoaded = 0;
  offset = 0;
  hasSearched = false;
  list.innerHTML = '';
  countText.textContent = '';
  setActionsVisible(false);
  showStatus('유튜브에서 "' + keyword + '" 채널을 찾는 중이에요...');

  isLoading = true;
  try {
    await fillTo(SHOW_COUNT);
    hasSearched = true;
    render();
  } catch (error) {
    console.error(error);
    showStatus('검색 중 문제가 생겼어요: ' + error.message);
  } finally {
    isLoading = false;
  }
}

// ===== 다른 채널 보기 (다음 20개) =====
async function reroll() {
  if (isLoading || !hasSearched) return;
  offset += SHOW_COUNT;

  isLoading = true;
  try {
    if (sortedResult().length < offset + SHOW_COUNT && canLoadMore()) {
      showStatus('새로운 채널을 더 불러오는 중이에요...');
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

async function fillTo(needed) {
  while (sortedResult().length < needed && canLoadMore()) {
    await loadMore();
  }
}

function canLoadMore() {
  if (pagesLoaded === 0) return true;
  const hasNext = channelPageToken !== null || videoPageToken !== null;
  return hasNext && pagesLoaded < MAX_PAGES;
}

// 채널 검색 + 인기 영상 검색을 동시에 해서 후보 모으기
async function loadMore() {
  const firstTime = pagesLoaded === 0;
  const empty = Promise.resolve({ ids: [], token: null });

  const results = await Promise.all([
    firstTime || channelPageToken ? searchIds('channel', channelPageToken) : empty,
    firstTime || videoPageToken ? searchIds('video', videoPageToken) : empty
  ]);
  const channelResult = results[0];
  const videoResult = results[1];

  pagesLoaded++;
  channelPageToken = channelResult.token;
  videoPageToken = videoResult.token;

  // 적합도 계산용 기록
  channelResult.ids.forEach(function (id) { getHit(id).channel = true; });
  videoResult.ids.forEach(function (id) { getHit(id).videos++; });

  // 두 결과를 번갈아 섞어서 중복 없이 모으기
  const existingIds = new Set(pool.map(function (c) { return c.id; }));
  const ids = [];
  const maxLength = Math.max(channelResult.ids.length, videoResult.ids.length);
  for (let i = 0; i < maxLength; i++) {
    [channelResult.ids[i], videoResult.ids[i]].forEach(function (id) {
      if (id && !existingIds.has(id) && !ids.includes(id)) ids.push(id);
    });
  }
  if (ids.length === 0) return;

  // 채널 상세 정보 (한 번에 50개씩)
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

  const newChannels = items
    .map(toChannelData)
    .filter(function (c) {
      if (c.subscribers === null || c.subscribers < MIN_SUBSCRIBERS) return false;
      if (KOREA_ONLY && !c.korean) return false;
      return true;
    });

  newChannels.sort(function (a, b) { return ids.indexOf(a.id) - ids.indexOf(b.id); });
  const base = pool.length;
  newChannels.forEach(function (c, i) { c.rank = base + i; });
  shuffle(newChannels).forEach(function (c, i) { c.order = base + i; });
  newChannels.forEach(function (c) { pool.push(c); });
}

// type: 'channel' = 채널 검색, 'video' = 조회수 높은 영상 검색
async function searchIds(type, pageToken) {
  const params = {
    part: 'snippet',
    type: type,
    q: currentQuery,
    maxResults: '50',
    regionCode: 'KR',
    relevanceLanguage: 'ko',
    key: API_KEY
  };
  if (type === 'video') params.order = 'viewCount';
  if (pageToken) params.pageToken = pageToken;

  const data = await fetchJson('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams(params));
  const ids = (data.items || []).map(function (item) {
    return type === 'channel' ? item.id.channelId : item.snippet.channelId;
  });
  return { ids: ids, token: data.nextPageToken || null };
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
    lastUpload: undefined   // 아직 확인 전
  };
}

// 한국 채널 판단: 국가가 KR이면 통과, 국가 없으면 한글 포함 여부로 판단
function isKoreanChannel(info) {
  if (info.country) return info.country === 'KR';
  return /[가-힣]/.test(info.title + ' ' + (info.description || ''));
}

// ===== 적합도 =====
function makeTokens(text) {
  const tokens = text.toLowerCase().split(/\s+/).filter(function (t) { return t.length >= 2; });
  return tokens.length > 0 ? tokens : [text.toLowerCase()];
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
  return s;
}

function reshuffle() {
  shuffle(pool).forEach(function (c, i) { c.order = i; });
}

function matchesSize(c) {
  const range = SIZE_RANGES[currentSize];
  return c.subscribers >= range[0] && c.subscribers < range[1];
}

// 구독자 조건 + 적합도 조건 + 정렬
function sortedResult() {
  const sortBy = sortSelect.value;
  return pool
    .filter(function (c) { return matchesSize(c) && score(c) >= MIN_SCORE; })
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

  if (pool.length === 0) {
    countText.textContent = '';
    setActionsVisible(false);
    showStatus('조건에 맞는 한국 채널(구독자 1만 명 이상)을 찾지 못했어요. 다른 검색어를 입력해 보세요.');
    return;
  }

  const result = sortedResult();
  if (result.length === 0) {
    countText.textContent = '🎯 ' + currentTopic;
    setActionsVisible(false);
    showStatus('이 조건에 맞는 채널이 없어요. 다른 구독자 규모를 선택해 보세요.');
    return;
  }

  if (offset >= result.length) offset = 0;
  const shown = result.slice(offset, offset + SHOW_COUNT);

  hideStatus();
  countText.textContent = '🎯 ' + currentTopic + ' · 후보 ' + result.length + '개 중 ' +
    (offset + 1) + '~' + (offset + shown.length) + '번째';
  setActionsVisible(true);

  shown.forEach(function (c) {
    list.appendChild(createCard(c));
  });

  // 최근 업로드 날짜는 화면에 보이는 채널만 가져오기
  loadLastUploads(shown).then(function () {
    if (myRender === renderId) refreshUploadLabels();
  });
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

// ===== 엑셀(CSV) 내려받기 =====
async function exportCsv() {
  if (!hasSearched || isLoading) return;
  const result = sortedResult();
  if (result.length === 0) return;

  isLoading = true;
  showStatus('엑셀 파일을 만드는 중이에요... (채널 ' + result.length + '개의 최근 업로드 날짜 확인 중)');
  try {
    await loadLastUploads(result);
  } finally {
    isLoading = false;
  }

  const rows = [['채널명', '핸들', '구독자', '영상 수', '평균 조회수', '최근 업로드', '이메일', '채널 링크', '소개']];
  result.forEach(function (c) {
    rows.push([
      c.title,
      c.handle,
      c.subscribers,
      c.videos,
      c.avgViews,
      c.lastUpload ? c.lastUpload.slice(0, 10) : '',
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