<script setup lang="ts">
export interface RouteWait {
  route: 'DOMESTIC' | 'INTERNATIONAL';
  attempts: number;
  signedIn: number;
  notSignedIn: number;
  medianSeconds: number | null;
  p90Seconds: number | null;
  slowestSeconds: number | null;
}

defineProps<{ days: number; routes: RouteWait[] }>();

const AREA: Record<RouteWait['route'], string> = { DOMESTIC: '+86 內地', INTERNATIONAL: '+852 香港、+853 澳門' };

function duration(seconds: number | null) {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
}
</script>

<template>
  <div class="otp-wait">
    <div class="mt-card-head">
      <div>
        <h3>驗證碼等待時間（最近 {{ days }} 天）</h3>
        <p>從司機首次申請驗證碼算至登入成功，含輸入時間，可作為簡訊到達速度上限參考。</p>
      </div>
    </div>
    <div class="mt-table-wrap otp-wait__wrap">
      <table class="mt-table otp-wait__table">
        <thead>
          <tr>
            <th>號碼區</th>
            <th class="num">申請登入</th>
            <th class="num">已登入</th>
            <th class="num">申請後沒登入</th>
            <th class="num">中位數</th>
            <th class="num">最慢一成</th>
            <th class="num">最慢</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in routes" :key="item.route">
            <td class="mt-nowrap"><strong>{{ AREA[item.route] }}</strong></td>
            <td class="num">{{ item.attempts }}</td>
            <td class="num">{{ item.signedIn }}</td>
            <td class="num">{{ item.notSignedIn }}</td>
            <td class="num">{{ duration(item.medianSeconds) }}</td>
            <td class="num">{{ duration(item.p90Seconds) }}</td>
            <td class="num">{{ duration(item.slowestSeconds) }}</td>
          </tr>
          <tr v-if="!routes.length">
            <td colspan="7" class="mt-empty"><span>暫無驗證碼登入統計</span></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="hint" style="margin: 0">同一次登入中按「重新發送」只算一次。開發模式登入不計入。</p>
  </div>
</template>

<style scoped>
.otp-wait {
  display: grid;
  gap: 12px;
}

.otp-wait__wrap {
  border: 1px solid #edf1f6;
  border-radius: 12px;
}

.otp-wait__table {
  min-width: 600px;
}

.otp-wait__table td.num,
.otp-wait__table th.num {
  font-variant-numeric: tabular-nums;
}
</style>
