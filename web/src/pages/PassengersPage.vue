<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, errorText } from '../api';
import PageBack from '../components/PageBack.vue';
import { copyText } from '../device';
import { shortTime } from '../format';
import { t } from '../i18n';
import { pickedPassenger, type BookPassenger } from '../passenger-pick';
import { toast } from '../toast';

/**
 * 客人通訊錄: the passengers of the orders this driver put out, read from those orders. Only
 * their own: a driver who took an order does not get its passenger here.
 */
interface BlockedPassenger {
  id: string;
  passengerContact: string;
  createdAt: string;
}

const router = useRouter();
const passengers = ref<BookPassenger[]>([]);
const blockedList = ref<BlockedPassenger[]>([]);
const blockedOpen = ref(true);
const loaded = ref(false);
const error = ref('');
const query = ref('');

const blockedContacts = computed(() => new Set(blockedList.value.map((item) => item.passengerContact)));

const shown = computed(() => {
  const word = query.value.trim().toLowerCase();
  if (!word) return passengers.value;
  return passengers.value.filter((item) => `${item.name ?? ''} ${item.contact}`.toLowerCase().includes(word));
});

async function copy(contact: string) {
  toast((await copyText(contact)) ? '已複製號碼' : '複製失敗，請長按號碼自行複製');
}

function newOrderFor(passenger: BookPassenger) {
  pickedPassenger.value = passenger;
  void router.push('/app/new');
}

async function blockContact(contact: string) {
  if (!confirm(t(`確定封鎖 ${contact}？封鎖後對方無法向你的名片頁、特價車及拼車下單。`))) return;
  error.value = '';
  try {
    const created = await api<BlockedPassenger>('POST', '/me/blocked-passengers', { passengerContact: contact });
    if (!blockedList.value.some((item) => item.id === created.id)) {
      blockedList.value = [created, ...blockedList.value];
    }
    toast('已加入封鎖名單');
  } catch (e) {
    error.value = errorText(e);
  }
}

async function unblock(item: BlockedPassenger) {
  error.value = '';
  try {
    await api('DELETE', `/me/blocked-passengers/${item.id}`);
    blockedList.value = blockedList.value.filter((row) => row.id !== item.id);
    toast('已解除封鎖');
  } catch (e) {
    error.value = errorText(e);
  }
}

onMounted(async () => {
  try {
    const [list, blocked] = await Promise.all([
      api<BookPassenger[]>('GET', '/orders/passengers'),
      api<BlockedPassenger[]>('GET', '/me/blocked-passengers').catch(() => [] as BlockedPassenger[]),
    ]);
    passengers.value = list;
    blockedList.value = blocked;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    loaded.value = true;
  }
});
</script>

<template>
  <div class="page">
    <PageBack :title="t('客人通訊錄')" fallback="/app/me" />
    <div v-if="error" class="notice error">{{ error }}</div>
    <p class="hint passengers__about">{{ t('你出過的單的乘客會自動出現在這裡，只有你看得到。接你的單的司機不會得到這份名單。') }}</p>

    <input v-if="passengers.length > 5" v-model="query" class="line-input passengers__search" :aria-label="t('找客人')" :placeholder="t('輸入稱呼或電話')" />

    <section v-for="passenger in shown" :key="passenger.contact" class="card passengers__card">
      <div class="passengers__head">
        <strong>{{ passenger.name ? t(passenger.name) : t('沒有稱呼') }}</strong>
        <span class="hint">{{ t(passenger.trips > 0 ? `搭過 ${passenger.trips} 次` : '還沒成行') }}</span>
      </div>
      <div class="passengers__phone">{{ passenger.contact }}</div>
      <p class="hint passengers__last">{{ t(`最近：${shortTime(passenger.lastPickupAt)} ${passenger.lastRoute}`) }}</p>
      <div class="passengers__actions">
        <a class="chip" :href="`tel:${passenger.contact.replace(/\s/g, '')}`">{{ t('致電') }}</a>
        <button class="chip" type="button" @click="copy(passenger.contact)">{{ t('複製號碼') }}</button>
        <button class="chip chip--on" type="button" @click="newOrderFor(passenger)">{{ t('出單') }}</button>
        <button
          v-if="!blockedContacts.has(passenger.contact)"
          class="chip passengers__block-chip"
          type="button"
          @click="blockContact(passenger.contact)"
        >
          {{ t('封鎖') }}
        </button>
        <span v-else class="chip passengers__blocked-chip">{{ t('已封鎖') }}</span>
      </div>
    </section>

    <details
      v-if="blockedList.length > 0"
      class="card passengers__blocked-card"
      :open="blockedOpen"
      @toggle="blockedOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary class="passengers__blocked-summary">
        <strong>{{ t(`已封鎖的號碼（${blockedList.length}）`) }}</strong>
        <span class="hint">{{ t(blockedOpen ? '收起' : '展開') }}</span>
      </summary>
      <p class="hint passengers__blocked-desc">{{ t('以下號碼無法向你的名片頁、特價車及拼車下單。') }}</p>
      <div v-for="item in blockedList" :key="item.id" class="passengers__blocked-row">
        <div>
          <strong class="passengers__blocked-phone">{{ item.passengerContact }}</strong>
          <div class="hint">{{ t(`${shortTime(item.createdAt)} 加入封鎖`) }}</div>
        </div>
        <button class="chip" type="button" @click="unblock(item)">{{ t('解除封鎖') }}</button>
      </div>
    </details>

    <p v-if="loaded && !error && passengers.length === 0" class="card muted">{{ t('還沒有客人。出了第一張單之後，乘客會出現在這裡。') }}</p>
    <p v-else-if="loaded && shown.length === 0" class="muted">{{ t('找不到符合的客人。') }}</p>
  </div>
</template>

<style scoped>
.passengers__about {
  margin: 0 var(--space-xs) var(--space-md);
}
.passengers__search {
  margin-bottom: var(--space-md);
}
.passengers__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-md);
}
.passengers__phone {
  margin-top: var(--space-xs);
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.passengers__last {
  margin: var(--space-xs) 0 var(--space-md);
}
.passengers__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
}
.passengers__block-chip {
  color: var(--color-error);
  border-color: rgba(192, 58, 58, 0.3);
}
.passengers__blocked-chip {
  color: var(--color-text-muted);
  cursor: default;
}
.passengers__blocked-card {
  margin-top: var(--space-md);
}
.passengers__blocked-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: pointer;
  list-style: none;
}
.passengers__blocked-summary::-webkit-details-marker {
  display: none;
}
.passengers__blocked-desc {
  margin: var(--space-xs) 0 var(--space-sm);
}
.passengers__blocked-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-sm);
  padding-top: var(--space-sm);
  margin-top: var(--space-sm);
  border-top: 1px solid var(--color-divider);
}
.passengers__blocked-phone {
  font-variant-numeric: tabular-nums;
}
</style>
