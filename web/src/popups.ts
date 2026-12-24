import { reactive } from 'vue';

/**
 * The pop-ups over the driver app take turns: the App 意向問卷 and optional App update prompt wait
 * while the 彈窗廣告 is being looked up or is showing, and come up once it is closed, so they never
 * overlap or flicker.
 */
export const popups = reactive({
  updateNotice: 'none' as 'pending' | 'none' | 'shown',
  closeUpdateNotice: null as (() => void) | null,
  appUpdateRequired: false,
  /** The App 意向問卷 is asking right now; the 下載 App 橫幅 waits until it is answered or skipped. */
  appInterestAsking: false,
});
