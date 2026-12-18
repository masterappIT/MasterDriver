import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { CARD_HEIGHT, CARD_WIDTH, PHOTO_WIDTH, SQUARE, cardSvg, fit, previewHtml, previewTags, squareSvg, type CardData } from './preview-card';

const card: CardData = {
  kind: 'profile',
  name: '陳師傅',
  vehicle: '7座商務車 · 兩地牌',
  languages: ['粵語', '普通話'],
  intro: '十年跨境接送經驗，準時、車廂整潔，深圳灣、皇崗、港珠澳大橋都熟，機場接送可以舉牌，行李多也沒問題，歡迎預約。',
  completedTrips: 128,
  photo: null,
};

test('the preview page escapes what drivers typed', () => {
  const html = previewHtml({ title: '陳師傅"><script>x</script>', description: 'a & b', url: 'https://md.test/p/abcd', image: 'https://md.test/i.jpg' });
  assert.ok(!html.includes('<script>x'));
  assert.ok(html.includes('&quot;&gt;&lt;script&gt;'));
  assert.ok(html.includes('content="a &amp; b"'));
  assert.ok(html.includes('<meta name="robots" content="noindex, nofollow" />'));
});

test('a 名片頁 card shows languages, two lines of the intro and how to book; a confirmation card none of these', () => {
  const profile = cardSvg(card);
  assert.ok(profile.includes('司機名片'));
  assert.ok(profile.includes('7座商務車 · 兩地牌 · 會說粵語、普通話'));
  assert.ok(profile.includes('十年跨境接送經驗'));
  assert.equal((profile.match(/…<\/text>/g) ?? []).length, 1, 'a long intro stops at two lines, the second cut');
  assert.ok(profile.includes('點開直接約車，不用註冊'));
  assert.ok(!profile.includes('點開連結'));

  const confirm = cardSvg({ ...card, kind: 'confirm' });
  assert.ok(confirm.includes('為你安排的行程'));
  assert.ok(!confirm.includes('會說粵語'), 'languages are for the 名片頁 card');
  assert.ok(!confirm.includes('十年跨境'), 'the intro is for the 名片頁 card');
  assert.ok(confirm.includes('點開連結，確認時間與上車地點'));
});

test('a card without a photo draws the first character of the name; text in it is escaped', () => {
  const svg = cardSvg({ ...card, name: '<陳>師傅' });
  assert.ok(svg.includes('>&lt;</text>'), 'the initial');
  assert.ok(!svg.includes('<陳>'));
});

test('a long line is cut with an ellipsis', () => {
  assert.equal(fit('短', 30, 500), '短');
  const long = fit('香港國際機場客運大樓 往返 廣州白雲國際機場二號航站樓', 30, 300);
  assert.ok(long.endsWith('…'));
  assert.ok(long.length < 20);
});

test('a card with a photo renders to a 1200 × 630 JPEG', async () => {
  const photo = await sharp({ create: { width: PHOTO_WIDTH, height: CARD_HEIGHT, channels: 3, background: '#6d7887' } }).jpeg().toBuffer();
  const jpeg = await sharp(Buffer.from(cardSvg({ ...card, photo: `data:image/jpeg;base64,${photo.toString('base64')}` })))
    .jpeg()
    .toBuffer();
  const meta = await sharp(jpeg).metadata();
  assert.equal(meta.width, CARD_WIDTH);
  assert.equal(meta.height, CARD_HEIGHT);
  assert.equal(meta.format, 'jpeg');
});

test('a confirmation card counts trips arranged and says who answers for it; a 名片頁 card counts trips driven', () => {
  const profile = cardSvg(card);
  assert.ok(profile.includes('已完成 128 張'), 'shortened to sit with the contact labels');
  assert.ok(!profile.includes('負責'));

  const confirm = cardSvg({ ...card, kind: 'confirm', owner: { line: '行程由陳師傅負責，有問題請找陳師傅', next: '下次用車，可直接在陳師傅的名片頁約' } });
  assert.ok(confirm.includes('已在 MasterDriver 安排 128 趟'));
  assert.ok(confirm.includes('行程由陳師傅負責，有問題請找陳師傅'));
  assert.ok(confirm.includes('下次用車，可直接在陳師傅的名片頁約'));

  const noPage = cardSvg({ ...card, kind: 'confirm', owner: { line: '行程由陳師傅負責，有問題請找陳師傅', next: null } });
  assert.ok(!noPage.includes('名片頁約'));
});

test('the band under the photo shows where the plates are from, and the contact labels only what the driver has', () => {
  const svg = cardSvg({
    ...card,
    vehicle: '埃爾法・黑',
    plates: { regions: ['香港', '粵Z'], label: '兩地牌・7座' },
    contacts: { whatsapp: true, wechat: false, phone: true },
  });
  assert.ok(svg.includes('>香港</text>') && svg.includes('>粵Z</text>') && svg.includes('兩地牌・7座'));
  assert.ok(svg.includes('WhatsApp') && svg.includes('電話'));
  assert.ok(!svg.includes('微信'), 'no WeChat ID, no WeChat label');
  assert.ok(svg.includes('MasterDriver'), 'the brand in the band above');
});

test('a photo is fitted whole into its space, never cut', () => {
  const svg = cardSvg({ ...card, photo: 'data:image/jpeg;base64,AAAA' });
  assert.ok(svg.includes('preserveAspectRatio="xMidYMid meet"'));
  assert.ok(!svg.includes('slice'));
});

test('the tags nginx puts into a page are escaped and say the square’s size; no robots tag, the page has its own', () => {
  const tags = previewTags({ title: '李師傅"><b>', description: 'x', url: 'https://md.test/o/abcd', image: 'https://md.test/s.jpg', square: true }).join('\n');
  assert.ok(!tags.includes('"><b>'));
  assert.ok(tags.includes('<meta property="og:image:width" content="600" />'));
  assert.ok(tags.includes('<meta name="twitter:card" content="summary" />'));
  assert.ok(!tags.includes('robots'));
});

test('each square renders to a 600 × 600 JPEG; a driver without a photo gets the initial, escaped', async () => {
  for (const square of [
    { kind: 'driver' as const, name: '<李', photo: null },
    { kind: 'order' as const, badge: '有單', when: '10/16 02:57' },
    { kind: 'confirm' as const },
  ]) {
    const svg = squareSvg(square);
    assert.ok(!svg.includes('<李'));
    const meta = await sharp(await sharp(Buffer.from(svg)).jpeg().toBuffer()).metadata();
    assert.equal(meta.width, SQUARE);
    assert.equal(meta.height, SQUARE);
  }
  assert.ok(squareSvg({ kind: 'driver', name: '<李', photo: null }).includes('&lt;'));
  assert.ok(squareSvg({ kind: 'order', badge: '有單', when: '10/16 02:57' }).includes('10/16 02:57'));
  assert.ok(squareSvg({ kind: 'confirm' }).includes('<tspan fill="#f5c518">行程</tspan>'), '行程 in gold');
});

test('multilingual profile & confirm cards draw English and Simplified labels and keep HK plate gold', async () => {
  const enSvg = cardSvg({
    locale: 'en',
    kind: 'profile',
    name: 'Mr. Chan',
    vehicle: 'Alphard · Black',
    plates: { regions: ['HK', 'GD-Z'], label: 'Cross-Border Dual-Plate · 7-Seater' },
    contacts: { whatsapp: true, wechat: true, phone: true },
    languages: ['粵語', 'English'],
    intro: 'Experienced private driver for HK, Shenzhen & Macau.',
    completedTrips: 42,
    photo: null,
  });
  assert.ok(enSvg.includes('PRIVATE DRIVER'));
  assert.ok(enSvg.includes('Speaks Cantonese'));
  assert.ok(enSvg.includes('Book Direct · No Sign-Up'));
  assert.ok(enSvg.includes('42 Trips'));
  assert.ok(enSvg.includes('#f5c518') && enSvg.includes('>HK</text>'), 'HK stays gold badge in English');
  const enMeta = await sharp(await sharp(Buffer.from(enSvg)).jpeg().toBuffer()).metadata();
  assert.equal(enMeta.width, CARD_WIDTH);
  assert.equal(enMeta.height, CARD_HEIGHT);

  const hansSvg = cardSvg({
    locale: 'zh-Hans',
    kind: 'profile',
    name: '陈师傅',
    vehicle: '埃尔法・黑',
    plates: { regions: ['香港', '粤Z'], label: '两地牌・7座' },
    contacts: { whatsapp: true, wechat: true, phone: true },
    languages: ['粵語', '普通話'],
    intro: '十年跨境经验。',
    completedTrips: 8,
    photo: null,
  });
  assert.ok(hansSvg.includes('司机名片'));
  assert.ok(hansSvg.includes('会说粤语、普通话'));
  assert.ok(hansSvg.includes('点开直接约车，不用注册'));
  assert.ok(hansSvg.includes('已完成 8 单'));

  assert.ok(squareSvg({ kind: 'confirm', locale: 'en' }).includes('>YOUR</text>'));
  assert.ok(squareSvg({ kind: 'confirm', locale: 'zh-Hans' }).includes('>为你安排</text>'));
});
