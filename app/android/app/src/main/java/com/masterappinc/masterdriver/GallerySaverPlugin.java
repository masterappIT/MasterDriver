package com.masterappinc.masterdriver;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Write-only system gallery saver & system notification settings helper for MasterDriver.
 *
 * - Android 10+ (API 29+): writes directly into MediaStore.Images.Media (Pictures/MasterDriver)
 *   with ZERO storage read permissions (compliant with Google Play Photo & Video Permissions Policy
 *   and docs/legal/privacy.txt).
 * - Android <= 9 (API <= 28): requests WRITE_EXTERNAL_STORAGE (declared with maxSdkVersion="28")
 *   only when the driver explicitly taps "儲存到相簿".
 */
@CapacitorPlugin(
    name = "GallerySaver",
    permissions = {
        @Permission(
            strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE },
            alias = "legacyWrite"
        )
    }
)
public class GallerySaverPlugin extends Plugin {

    private static final String ALBUM_FOLDER = "MasterDriver";
    private static final String EC_ARG_ERROR = "ARGUMENT_ERROR";
    private static final String EC_PERMISSION_DENIED = "PERMISSION_DENIED";
    private static final String EC_SAVE_FAILED = "SAVE_FAILED";

    @PluginMethod
    public void saveImage(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("legacyWrite") != PermissionState.GRANTED) {
            requestPermissionForAlias("legacyWrite", call, "legacyWriteCallback");
            return;
        }
        performSave(call);
    }

    @PermissionCallback
    private void legacyWriteCallback(PluginCall call) {
        if (getPermissionState("legacyWrite") != PermissionState.GRANTED) {
            call.reject("Storage write permission denied", EC_PERMISSION_DENIED);
            return;
        }
        performSave(call);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context context = getContext();
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.fromParts("package", context.getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.fromParts("package", context.getPackageName(), null))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
                call.resolve();
            } catch (Exception inner) {
                call.reject("Unable to open notification settings: " + inner.getMessage());
            }
        }
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String raw = call.getString("url");
        if (raw == null) {
            call.reject("HTTPS URL required", EC_ARG_ERROR);
            return;
        }
        String trimmed = raw.trim();
        if (!trimmed.toLowerCase(Locale.ROOT).startsWith("https://")) {
            call.reject("HTTPS URL required", EC_ARG_ERROR);
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(trimmed));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            call.reject("Unable to open external URL: " + ex.getMessage());
        }
    }

    private void performSave(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String filePath = call.getString("path");
        if ((dataUrl == null || dataUrl.isEmpty()) && (filePath == null || filePath.isEmpty())) {
            call.reject("Either dataUrl or path is required", EC_ARG_ERROR);
            return;
        }

        String rawName = call.getString("filename", "masterdriver.png");
        String mimeType = resolveMimeType(dataUrl, rawName);
        String extension = "image/jpeg".equals(mimeType) ? ".jpg" : ".png";
        String baseName = sanitizeBaseName(rawName);
        String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
        String displayName = baseName + "_" + stamp + extension;

        try {
            String savedUri;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                savedUri = saveViaMediaStoreQ(displayName, mimeType, dataUrl, filePath);
            } else {
                savedUri = saveLegacyPublicPictures(displayName, mimeType, dataUrl, filePath);
            }
            JSObject result = new JSObject();
            result.put("uri", savedUri);
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("Failed to save image to gallery: " + ex.getMessage(), EC_SAVE_FAILED);
        }
    }

    private String saveViaMediaStoreQ(String displayName, String mimeType, String dataUrl, String filePath) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, displayName);
        values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
        values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + ALBUM_FOLDER);
        values.put(MediaStore.Images.Media.IS_PENDING, 1);

        Uri itemUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (itemUri == null) {
            throw new IOException("MediaStore.insert returned null");
        }

        try (OutputStream out = resolver.openOutputStream(itemUri)) {
            if (out == null) {
                throw new IOException("Unable to open MediaStore OutputStream");
            }
            writeImageBytes(out, dataUrl, filePath);
        } catch (Exception ex) {
            resolver.delete(itemUri, null, null);
            if (ex instanceof IOException) throw (IOException) ex;
            throw new IOException(ex.getMessage(), ex);
        }

        ContentValues publish = new ContentValues();
        publish.put(MediaStore.Images.Media.IS_PENDING, 0);
        resolver.update(itemUri, publish, null, null);
        return itemUri.toString();
    }

    @SuppressWarnings("deprecation")
    private String saveLegacyPublicPictures(String displayName, String mimeType, String dataUrl, String filePath) throws IOException {
        File picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
        File albumDir = new File(picturesDir, ALBUM_FOLDER);
        if (!albumDir.exists() && !albumDir.mkdirs()) {
            throw new IOException("Unable to create Pictures/" + ALBUM_FOLDER);
        }
        File target = new File(albumDir, displayName);
        try (OutputStream out = new FileOutputStream(target)) {
            writeImageBytes(out, dataUrl, filePath);
        }
        MediaScannerConnection.scanFile(
            getContext(),
            new String[] { target.getAbsolutePath() },
            new String[] { mimeType },
            null
        );
        return Uri.fromFile(target).toString();
    }

    private void writeImageBytes(OutputStream out, String dataUrl, String filePath) throws IOException {
        if (dataUrl != null && !dataUrl.isEmpty()) {
            int comma = dataUrl.indexOf(',');
            String base64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            out.write(bytes);
            out.flush();
            return;
        }
        Uri parsed = Uri.parse(filePath);
        File source = "file".equalsIgnoreCase(parsed.getScheme()) && parsed.getPath() != null
            ? new File(parsed.getPath())
            : new File(filePath);
        try (InputStream in = new FileInputStream(source)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            out.flush();
        }
    }

    private static String resolveMimeType(String dataUrl, String filename) {
        if (dataUrl != null && dataUrl.startsWith("data:image/jpeg")) return "image/jpeg";
        if (dataUrl != null && dataUrl.startsWith("data:image/jpg")) return "image/jpeg";
        String lower = filename == null ? "" : filename.toLowerCase(Locale.US);
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "image/png";
    }

    private static String sanitizeBaseName(String filename) {
        if (filename == null || filename.isEmpty()) return "masterdriver";
        String name = filename;
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        int dot = name.lastIndexOf('.');
        if (dot > 0) name = name.substring(0, dot);
        String cleaned = name.replaceAll("[^a-zA-Z0-9_-]", "_");
        return cleaned.isEmpty() ? "masterdriver" : cleaned;
    }
}
