<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { api } from '../api';
import { notify } from '../feedback';

const form = reactive({ currentPassword: '', newPassword: '', confirm: '' });
const saving = ref(false);

const lengthOk = computed(() => form.newPassword.length >= 12);
const matchOk = computed(() => form.confirm.length > 0 && form.newPassword === form.confirm);
const mismatch = computed(() => form.confirm.length > 0 && form.newPassword !== form.confirm);
const canSubmit = computed(() => form.currentPassword.length > 0 && lengthOk.value && matchOk.value);

async function submit() {
  if (!canSubmit.value || saving.value) return;
  saving.value = true;
  try {
    await api('POST', '/auth/password', { currentPassword: form.currentPassword, newPassword: form.newPassword });
    Object.assign(form, { currentPassword: '', newPassword: '', confirm: '' });
    notify('密碼已修改，其他裝置上的登入已失效');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>修改密碼</h1>
        <p class="page-head__desc">修改後，其他裝置上目前登入的 session 會立即失效，需以新密碼重新登入。</p>
      </div>
    </div>

    <form class="mt-card password-page__card" @submit.prevent="submit">
      <div class="mt-card-head">
        <div>
          <h2>登入密碼設定</h2>
          <p>請勿與其他系統共用密碼，並定期更換以保障後台安全。</p>
        </div>
      </div>

      <div class="password-page__fields">
        <label class="field">
          目前密碼
          <input v-model="form.currentPassword" class="input" type="password" autocomplete="current-password" required />
        </label>
        <label class="field">
          新密碼
          <input v-model="form.newPassword" class="input" type="password" minlength="12" autocomplete="new-password" placeholder="至少 12 個字元" required />
        </label>
        <label class="field">
          確認新密碼
          <input v-model="form.confirm" class="input" type="password" autocomplete="new-password" placeholder="再輸入一次" required />
        </label>
      </div>

      <div class="password-page__rules" aria-live="polite">
        <span class="password-page__rule" :class="{ 'is-ok': lengthOk }">
          {{ lengthOk ? '✓' : '○' }} 至少 12 個字元
        </span>
        <span class="password-page__rule" :class="{ 'is-ok': matchOk, 'is-bad': mismatch }">
          {{ matchOk ? '✓' : mismatch ? '✕' : '○' }} 兩次輸入一致
        </span>
      </div>

      <div class="mt-save-bar">
        <span v-if="mismatch" class="mt-save-bar__dirty" style="color: var(--color-danger-text)">兩次輸入的新密碼不一致</span>
        <span v-else class="mt-save-bar__meta">建議混合英文字母、數字與符號</span>
        <div class="mt-save-bar__actions">
          <button class="button" type="submit" :disabled="!canSubmit || saving">{{ saving ? '修改中…' : '更新密碼' }}</button>
        </div>
      </div>
    </form>
  </section>
</template>

<style scoped>
.password-page__card {
  max-width: 780px;
}

.password-page__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 16px;
  align-items: end;
}

.password-page__rules {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.password-page__rule {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid #e2eaf4;
  border-radius: 999px;
  background: #f8fafd;
  color: #647892;
  font-size: 12px;
  font-weight: 600;
}

.password-page__rule.is-ok {
  border-color: #b7e4cc;
  background: #dcf5e8;
  color: #0e6b43;
}

.password-page__rule.is-bad {
  border-color: #f2c2c2;
  background: #fee2e2;
  color: #a82424;
}
</style>
