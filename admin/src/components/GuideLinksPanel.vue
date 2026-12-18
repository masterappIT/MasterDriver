<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';
import { notify } from '../feedback';

export interface GuideLink {
  slug: string | null;
  title: string;
  description: string;
  url: string;
}

const guides = ref<GuideLink[] | null>(null);
const error = ref('');

async function load() {
  error.value = '';
  try {
    guides.value = (await api<{ items: GuideLink[] }>('GET', '/guides')).items;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

onMounted(load);

const simplified = (url: string) => `${url}?lang=zh-Hans`;

/** Split a URL right after slashes so browsers break lines cleanly between segments, never mid-word. */
function urlSegments(url: string): string[] {
  const parts = url.split('/');
  return parts.map((part, idx) => (idx < parts.length - 1 ? `${part}/` : part));
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify(done);
  } catch {
    notify('複製失敗，請直接選取連結複製', true);
  }
}
</script>

<template>
  <div class="mt-panel">
    <div class="mt-toolbar">
      <div>
        <h3>使用教學連結</h3>
        <p class="mt-muted">不用登入就能打開；內地司機可發送簡體連結（打開即顯示简体）。</p>
      </div>
      <span v-if="guides" class="mt-muted">共 {{ guides.length }} 個</span>
    </div>
    <div v-if="error" class="mt-summary">
      <span style="color: var(--color-danger-text)">{{ error }}</span>
      <button type="button" class="mt-action" @click="load">重試</button>
    </div>
    <div class="mt-table-wrap">
      <table class="mt-table">
        <thead>
          <tr>
            <th>教學</th>
            <th>連結</th>
            <th class="mt-nowrap">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="guide in guides ?? []" :key="guide.url">
            <td style="min-width: 190px">
              <strong>{{ guide.title }}</strong>
              <small class="mt-muted" style="display: block; margin-top: 2px">{{ guide.description }}</small>
            </td>
            <td class="guide-links__cell">
              <a :href="guide.url" target="_blank" rel="noopener noreferrer" class="guide-links__url">
                <template v-for="(seg, idx) in urlSegments(guide.url)" :key="idx">{{ seg }}<wbr /></template>
              </a>
            </td>
            <td class="mt-actions mt-nowrap">
              <button type="button" @click="copy(guide.url, `${guide.title}連結已複製`)">複製連結</button>
              <button type="button" @click="copy(simplified(guide.url), `${guide.title}簡體連結已複製`)">簡體連結</button>
            </td>
          </tr>
          <tr v-if="!guides && !error">
            <td colspan="3" class="mt-empty"><span>載入中…</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.guide-links__cell {
  min-width: 240px;
}

.guide-links__url {
  display: inline-block;
  padding: 4px 8px;
  border: 1px solid #e2eaf4;
  border-radius: 8px;
  background: #f8fafd;
  color: #155dcc;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.45;
  word-break: keep-all;
}

.guide-links__url:hover {
  border-color: #93baf0;
  background: #edf5ff;
  text-decoration: none;
}
</style>
