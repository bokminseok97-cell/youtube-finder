// ===== 최신 영상 찾기 =====
const KOREAN_ONLY = true;     // 한국어 제목 영상만
const MIN_SCORE = 3;          // 적합도 최소 점수 (높일수록 엄격)
const SHORTS_MAX_SECONDS = 180; // 3분 이하 = 숏폼

// 비슷한 말 사전 (소문자로 적기, 자유롭게 추가)
const SYNONYMS = {
  '노션': ['notion'],
  '챗gpt': ['chatgpt', 'gpt', '챗지피티'],
  '엑셀': ['excel'],
  '파이썬': ['python'],
  '피그마': ['figma'],
  '포토샵': ['photoshop'],
  '프리미어': ['premiere', '프리미어프로'],
  '구글시트': ['google sheets', '스프레드시트']
};

const form = document.querySelector('#search-form');
const input = document.querySelector('#search');
const list = document.querySelector('#video-list');
const statusText = document.querySelector('#status');
const countText = document.querySelector('#count');
const sortSelect = document.querySelector('#sort');
const periodSelect = document.querySelector('#period');
const lectureCheck = document.querySelector('#lecture-only');
const showAllCheck = document.querySelector('#show-all');
const formatButtons = document.querySelectorAll('.format-btn');
const moreButton = document.querySelector('#more-btn');
const exportButton = document.querySelector('.export-btn');

const ORDERS = ['date', 'relevance', 'viewCount'];
const PERIOD_DAYS = { today: 1, week: 7, month: 30, year: 365 };
const FORMAT_LABELS = { all: '', long: ' · 롱폼', short: ' · 숏폼' };

let videos = [];
let pageTokens = {};
let relevanceRank = new Map();
let currentKeyword = '';
let keywordTokens = [];
let synonymTokens = [];
let currentFormat = 'all';
let searchedShort = false;   // 마지막 검색을 "짧은 영상만"으로 했는지
let hasSearched = false;
let isLoading = false;

// ===== 버튼 연결 =====
form.addEventListener('submit', function (event) {
  event.preventDefault();
  const keyword = input.value.trim();
  if (keyword) runSearch(keyword);
});

// 기간·강의만 → 다시 검색
[periodSelect, lectureCheck].forEach(function (el) {
  el.addEventListener('change', function () {
    if (hasSearched) runSearch(currentKeyword);
  });
});

// 정렬·관련 낮은 영상 보기 → 화면만 다시 그리기 (사용량 0)
sortSelect.addEventListener('change', render);
showAllCheck.addEventListener('change', render);

// 전체 / 롱폼 / 숏폼
formatButtons.forEach(function (button) {
  button.addEventListener('click', function () {
    if (isLoading) return;
    formatButtons.forEach(function (b) { b.classList.remove('active'); });
    button.classList.add('active');
    currentFormat = button.dataset.format;

    const needShort = currentFormat === 'short';
    if (hasSearched && needShort !== searchedShort) {
      runSearch(currentKeyword);   // 숏폼 ↔ 다른 것 전환 시에만 다시 검색
    } else {
      render();
    }
  });
});

moreButton.addEventListener('click', loadMore);
exportButton.addEventListener('click', exportCsv);

// ===== 검색 =====
async function runSearch(keyword) {
  if (isLoading) return;
  currentKeyword = keyword;
  keywordTokens = makeTokens(keyword);
  synonymTokens = makeSynonyms(keywordTokens);
  searchedShort = currentFormat === 'short';
  videos = [];
  pageTokens = {};
  relevanceRank = new Map();
  list.innerHTML = '';
  countText.textContent = '';
  exportButton.hidden = true;
  moreButton.hidden = true;
  showStatus('유튜브에서 "' + keyword + '" 영상을 찾는 중이에요...');

  isLoading = true;
  try {
    await fetchPage(true);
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
  if (isLoading || !hasMore()) return;
  isLoading = true;
  moreButton.textContent = '불러오는 중...';
  try {
    await fetchPage(false);
    render();
  } catch (error) {
    console.error(error);
    showError(error);
  } finally {
    isLoading = false;
    moreButton.textContent = '더 보기';
  }
}

function hasMore() {
  return ORDERS.some(function (o) { return pageTokens[o]; });
}

async function fetchPage(first) {
  const targets = ORDERS.filter(function (o) { return first || pageTokens[o]; });
  const results = await Promise.all(targets.map(searchByOrder));

  results.forEach(function (r) {
    if (r.order !== 'relevance') return;
    r.ids.forEach(function (id) {
      if (!relevanceRank.has(id)) relevanceRank.set(id, relevanceRank.size);
    });
  });

  const existing = new Set(videos.map(function (v) { return v.id; }));
  const ids = [];
  results.forEach(function (r) {
    r.ids.forEach(function (id) {
      if (id && !existing.has(id) && !ids.includes(id)) ids.push(id);
    });
  });
  if (ids.length === 0) return;

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const detailParams = new URLSearchParams({
      part: 'snippet,statistics,contentDetails',
      id: chunk.join(','),
      key: API_KEY
    });
    const detailData = await fetchJson('https://www.googleapis.com/youtube/v3/videos?' + detailParams);
    (detailData.items || [])
      .map(toVideoData)
      .filter(function (v) { return !KOREAN_ONLY || /[가-힣]/.test(v.title); })
      .forEach(function (v) { videos.push(v); });
  }
}

async function searchByOrder(order) {
  const query = currentKeyword + (lectureCheck.checked ? ' 강의' : '');
  const params = {
    part: 'snippet',
    type: 'video',
    q: query,
    maxResults: '50',
    order: order,
    regionCode: 'KR',
    relevanceLanguage: 'ko',
    key: API_KEY
  };

  const days = PERIOD_DAYS[periodSelect.value];
  if (days) {
    params.publishedAfter = new Date(Date.now() - days * 86400000).toISOString();
  }
  if (searchedShort) params.videoDuration = 'short';   // 숏폼이면 짧은 영상만 검색
  if (pageTokens[order]) params.pageToken = pageTokens[order];

  const data = await fetchJson('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams(params));
  pageTokens[order] = data.nextPageToken || null;

  const ids = (data.items || []).map(function (item) { return item.id.videoId; });
  return { order: order, ids: ids };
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
  const description = info.description || '';

  return {
    id: item.id,
    title: info.title,
    titleLower: info.title.toLowerCase(),
    descLower: description.toLowerCase(),
    channelTitle: info.channelTitle,
    channelLower: (info.channelTitle || '').toLowerCase(),
    publishedAt: info.publishedAt,
    thumbnail: thumb,
    views: Number(stats.viewCount) || 0,
    likes: Number(stats.likeCount) || 0,
    comments: Number(stats.commentCount) || 0,
    seconds: parseDuration(item.contentDetails ? item.contentDetails.duration : '')
  };
}

// 숏폼 판단: 3분 이하이거나 #shorts 태그
function isShort(v) {
  if (v.seconds > 0 && v.seconds <= SHORTS_MAX_SECONDS) return true;
  return /#shorts?\b/.test(v.titleLower + ' ' + v.descLower);
}

function matchesFormat(v) {
  if (currentFormat === 'long') return !isShort(v);
  if (currentFormat === 'short') return isShort(v);
  return true;
}

// ===== 적합도 =====
function makeTokens(text) {
  const tokens = text.toLowerCase().split(/\s+/).filter(function (t) { return t.length >= 2; });
  return tokens.length > 0 ? tokens : [text.toLowerCase()];
}

function makeSynonyms(tokens) {
  const result = [];
  tokens.forEach(function (t) {
    Object.keys(SYNONYMS).forEach(function (key) {
      if (t.includes(key)) {
        SYNONYMS[key].forEach(function (s) {
          if (!result.includes(s)) result.push(s);
        });
      }
    });
  });
  return result;
}

function score(v) {
  let s = 0;
  keywordTokens.forEach(function (t) {
    if (v.titleLower.includes(t)) s += 4;
    else if (v.descLower.includes(t)) s += 1;
    if (v.channelLower.includes(t)) s += 1;
  });
  synonymTokens.forEach(function (t) {
    if (v.titleLower.includes(t)) s += 2;
  });
  const rank = relevanceRank.get(v.id);
  if (rank !== undefined) {
    if (rank < 10) s += 2;
    else if (rank < 30) s += 1;
  }
  return s;
}

function fitLevel(s) {
  if (s >= 8) return { text: '적합도 높음', cls: 'high' };
  if (s >= MIN_SCORE) return { text: '적합도 보통', cls: 'mid' };
  return { text: '적합도 낮음', cls: 'low' };
}

// ===== 화면 그리기 =====
function render() {
  if (!hasSearched) return;
  list.innerHTML = '';

  const inFormat = videos.filter(matchesFormat);
  const visible = showAllCheck.checked
    ? inFormat.slice()
    : inFormat.filter(function (v) { return score(v) >= MIN_SCORE; });
  const hiddenCount = inFormat.length - visible.length;

  const sortBy = sortSelect.value;
  visible.sort(function (a, b) {
    if (sortBy === 'viewCount') return b.views - a.views;
    if (sortBy === 'relevance') {
      return (score(b) - score(a)) || (new Date(b.publishedAt) - new Date(a.publishedAt));
    }
    return new Date(b.publishedAt) - new Date(a.publishedAt);
  });

  if (visible.length === 0) {
    countText.textContent = '';
    exportButton.hidden = true;
    moreButton.hidden = !hasMore();
    if (inFormat.length === 0) {
      showStatus(currentFormat === 'long'
        ? '롱폼 영상이 없어요. "더 보기"로 더 불러오거나 다른 검색어를 입력해 보세요.'
        : '조건에 맞는 영상이 없어요. 기간을 늘리거나 다른 검색어를 입력해 보세요.');
    } else {
      showStatus('관련도가 높은 영상이 없어요. "관련 낮은 영상도 보기"를 켜거나 다른 검색어를 입력해 보세요.');
    }
    return;
  }

  hideStatus();
  countText.textContent = '🎬 ' + currentKeyword + FORMAT_LABELS[currentFormat] +
    ' · 영상 ' + visible.length + '개' +
    (hiddenCount > 0 ? ' (관련 낮은 ' + hiddenCount + '개 숨김)' : '');
  exportButton.hidden = false;
  moreButton.hidden = !hasMore();

  visible.forEach(function (v) {
    list.appendChild(createCard(v));
  });
}

function createCard(v) {
  const short = isShort(v);
  const card = document.createElement('a');
  card.className = 'video-card';
  card.dataset.id = v.id;
  card.href = short
    ? 'https://www.youtube.com/shorts/' + v.id
    : 'https://www.youtube.com/watch?v=' + v.id;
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
      <p class="video-fit"><span class="fit-label"></span></p>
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

  const fitWrap = card.querySelector('.video-fit');
  const level = fitLevel(score(v));
  const fitEl = card.querySelector('.fit-label');
  fitEl.textContent = '🎯 ' + level.text;
  fitEl.classList.add(level.cls);

  const formatEl = document.createElement('span');
  formatEl.className = 'format-label ' + (short ? 'short' : 'long');
  formatEl.textContent = short ? '📱 숏폼' : '🎬 롱폼';
  fitWrap.prepend(formatEl);

  const durationEl = card.querySelector('.duration');
  if (v.seconds > 0) {
    durationEl.textContent = formatDuration(v.seconds);
  } else {
    durationEl.remove();
  }

  return card;
}

// ===== 엑셀(CSV) 내려받기 (지금 화면 그대로) =====
function exportCsv() {
  const cards = list.querySelectorAll('.video-card');
  if (cards.length === 0) return;
  const shown = Array.from(cards).map(function (c) {
    return videos.find(function (v) { return v.id === c.dataset.id; });
  });

  const rows = [['업로드일', '형식', '제목', '채널', '조회수', '좋아요', '댓글', '길이', '적합도', '영상 링크']];
  shown.forEach(function (v) {
    const short = isShort(v);
    rows.push([
      formatDate(v.publishedAt),
      short ? '숏폼' : '롱폼',
      v.title,
      v.channelTitle,
      v.views,
      v.likes,
      v.comments,
      v.seconds > 0 ? formatDuration(v.seconds) : '',
      fitLevel(score(v)).text,
      short ? 'https://www.youtube.com/shorts/' + v.id : 'https://www.youtube.com/watch?v=' + v.id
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