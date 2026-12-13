package com.masterappinc.masterdriver;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static final String DEFAULT_PUSH_CHANNEL_ID = "masterdriver_alerts";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(GallerySaverPlugin.class);
        super.onCreate(savedInstanceState);
        ensureDefaultNotificationChannel();
    }

    private void ensureDefaultNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            DEFAULT_PUSH_CHANNEL_ID,
            getString(R.string.push_channel_alerts_name),
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(getString(R.string.push_channel_alerts_description));
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);
    }
}
