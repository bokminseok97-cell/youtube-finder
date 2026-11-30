// ===== 최신 영상 찾기 =====
const KOREAN_ONLY = true;   // 한국어 제목 영상만

const form = document.querySelector('#search-form');
const input = document.querySelector('#search');
const list = document.querySelector('#video-list');
const statusText = document.querySelector('#status');
const countText = document.querySelector('#count');
const sortSelect = document.querySelector('#sort');
const periodSelect = document.querySelector('#period');
const durationSelect = document.querySelector('#duration');
const lectureCheck = document.querySelector('#lecture-only');
const moreButton = document.querySelector('#more-btn');
const exportButton = document.querySelector('.export-btn');

let videos = [];
let nextPageToken = null;
let currentKeyword = '';
let hasSearched = false;
let isLoading = false;

const PERIOD_DAYS = { today: 1, week: 7, month: 30, year: 365 };

// ===== 버튼 연결 =====
form.addEventListener('submit', function (event) {
  event.preventDefault();
  const keyword = input.value.trim();
  if (keyword) runSearch(keyword);
});

// 옵션을 바꾸면 같은 검색어로 다시 검색
[sortSelect, periodSelect, durationSelect, lectureCheck].forEach(function (el) {
  el.addEventListener('change', function () {
    if (hasSearched) runSearch(currentKeyword);
  });
});

moreButton.addEventListener('click', loadMore);
exportButton.addEventListener('click', exportCsv);

// ===== 검색 =====
async function runSearch(keyword) {
  if (isLoading) return;
  currentKeyword = keyword;
  videos = [];
  nextPageToken = null;
  list.innerHTML = '';
  countText.textContent = '';
  setActionsVisible(false);
  moreButton.hidden = true;
  showStatus('유튜브에서 "' + keyword + '" 영상을 찾는 중이에요...');

  isLoading = true;
  try {
    await fetchPage();
    hasSearched = true;
    render();
  } catch (error) {
    console.error(error);
    showError(error);
  } finally {
    isLoading = false;
  }
}

async function loadMore() {
  if (isLoading || !nextPageToken) return;
  isLoading = true;
  moreButton.textContent = '불러오는 중...';
  try {
    await fetchPage();
    render();
  } catch (error) {
    console.error(error);
    showError(error);
  } finally {
    isLoading = false;
    moreButton.textContent = '더 보기';
  }
}

// 영상 50개 검색 → 조회수·길이 등 상세 정보 가져오기
async function fetchPage() {
  const query = currentKeyword + (lectureCheck.checked ? ' 강의' : '');
  const params = {
    part: 'snippet',
    type: 'video',
    q: query,
    maxResults: '50',
    order: sortSelect.value,
    regionCode: 'KR',
    relevanceLanguage: 'ko',
    key: API_KEY
  };

  const days = PERIOD_DAYS[periodSelect.value];
  if (days) {
    params.publishedAfter = new Date(Date.now() - days * 86400000).toISOString();
  }
  if (durationSelect.value !== 'any') params.videoDuration = durationSelect.value;
  if (nextPageToken) params.pageToken = nextPageToken;

  const searchData = await fetchJson('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams(params));
  nextPageToken = searchData.nextPageToken || null;

  const existing = new Set(videos.map(function (v) { return v.id; }));
  const ids = (searchData.items || [])
    .map(function (item) { return item.id.videoId; })
    .filter(function (id) { return id && !existing.has(id); });
  if (ids.length === 0) return;

  const detailParams = new URLSearchParams({
    part: 'snippet,statistics,contentDetails',
    id: ids.join(','),
    key: API_KEY
  });
  const detailData = await fetchJson('https://www.googleapis.com/youtube/v3/videos?' + detailParams);
  const items = (detailData.items || []).map(toVideoData);

  // 검색 결과 순서 유지
  items.sort(function (a, b) { return ids.indexOf(a.id) - ids.indexOf(b.id); });

  items
    .filter(function (v) { return !KOREAN_ONLY || /[가-힣]/.test(v.title); })
    .forEach(function (v) { videos.push(v); });
}

async function fetchJson(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) {
    throw new Error((data.error && data.error.message) || response.status);
  }
  return data;
}

function toVideoData(item) {
  const info = item.snippet;
  const stats = item.statistics || {};
  const thumbs = info.thumbnails || {};
  const thumb = (thumbs.medium || thumbs.high || thumbs.default || {}).url || '';

  return {
    id: item.id,
    title: info.title,
    channelTitle: info.channelTitle,
    channelId: info.channelId,
    publishedAt: info.publishedAt,
    thumbnail: thumb,
    views: Number(stats.viewCount) || 0,
    likes: Number(stats.likeCount) || 0,
    comments: Number(stats.commentCount) || 0,
    seconds: parseDuration(item.contentDetails ? item.contentDetails.duration : '')
  };
}

// ===== 화면 그리기 =====
function render() {
  list.innerHTML = '';

  if (videos.length === 0) {
    countText.textContent = '';
    setActionsVisible(false);
    moreButton.hidden = true;
    showStatus('조건에 맞는 영상이 없어요. 기간을 늘리거나 다른 검색어를 입력해 보세요.');
    return;
  }

  hideStatus();
  countText.textContent = '🎬 ' + currentKeyword + ' · 영상 ' + videos.length + '개';
  setActionsVisible(true);
  moreButton.hidden = !nextPageToken;

  videos.forEach(function (v) {
    list.appendChild(createCard(v));
  });
}

function createCard(v) {
  const card = document.createElement('a');
  card.className = 'video-card';
  card.href = 'https://www.youtube.com/watch?v=' + v.id;
  card.target = '_blank';
  card.rel = 'noopener';

  card.innerHTML = `
    <div class="thumb">
      <img alt="" loading="lazy">
      <span class="duration"></span>
    </div>
    <div class="video-info">
      <h3 class="video-title"></h3>
      <p class="video-channel"></p>
      <p class="video-meta"></p>
      <p class="video-date"></p>
    </div>
  `;

  card.querySelector('img').src = v.thumbnail;
  card.querySelector('.video-title').textContent = v.title;
  card.querySelector('.video-channel').textContent = v.channelTitle;
  card.querySelector('.video-meta').textContent =
    '조회수 ' + formatNumber(v.views) + ' · 좋아요 ' + formatNumber(v.likes);

  const days = daysSince(v.publishedAt);
  const dateEl = card.querySelector('.video-date');
  dateEl.textContent = '📅 ' + formatDate(v.publishedAt) + ' 업로드 (' + formatAgo(days) + ')';
  if (days <= 3) {
    const badge = document.createElement('span');
    badge.className = 'new-badge';
    badge.textContent = 'NEW';
    dateEl.prepend(badge);
  }

  const durationEl = card.querySelector('.duration');
  if (v.seconds > 0) {
    durationEl.textContent = formatDuration(v.seconds);
  } else {
    durationEl.remove();
  }

  return card;
}

// ===== 엑셀(CSV) 내려받기 =====
function exportCsv() {
  if (videos.length === 0) return;

  const rows = [['업로드일', '제목', '채널', '조회수', '좋아요', '댓글', '길이', '영상 링크']];
  videos.forEach(function (v) {
    rows.push([
      formatDate(v.publishedAt),
      v.title,
      v.channelTitle,
      v.views,
      v.likes,
      v.comments,
      v.seconds > 0 ? formatDuration(v.seconds) : '',
      'https://www.youtube.com/watch?v=' + v.id
    ]);
  });

  const csv = rows.map(function (row) { return row.map(csvCell).join(','); }).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const today = new Date().toISOString().slice(0, 10);
  const safeKeyword = currentKeyword.replace(/[\\/:*?"<>|]/g, '');

  const link = document.createElement('a');
  link.href = url;
  link.download = '유튜브파인더_영상_' + safeKeyword + '_' + today + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

// ===== 도우미 함수 =====
function parseDuration(iso) {
  const m = (iso || '').match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/);
  if (!m) return 0;
  return (Number(m[1] || 0) * 86400) + (Number(m[2] || 0) * 3600) +
    (Number(m[3] || 0) * 60) + Number(m[4] || 0);
}

function formatDuration(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + ss;
  return m + ':' + ss;
}

function formatDate(dateString) {
  const d = new Date(dateString);
  return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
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

function showStatus(message) {
  statusText.textContent = message;
  statusText.style.display = 'block';
}

function hideStatus() {
  statusText.style.display = 'none';
}

function showError(error) {
  if (/quota/i.test(error.message)) {
    showStatus('오늘 유튜브 검색 한도를 다 썼어요. 매일 오후 5시(한국 시간)에 다시 쓸 수 있어요.');
  } else {
    showStatus('검색 중 문제가 생겼어요: ' + error.message);
  }
}

function setActionsVisible(visible) {
  exportButton.hidden = !visible;
}