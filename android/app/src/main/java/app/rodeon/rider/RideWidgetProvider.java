package app.rodeon.rider;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

/**
 * Home-screen START/STOP widget. Tapping the button sends rodeon://toggle to the app, which starts or
 * stops the ride and goes straight back to the background. GPS then keeps running in RodeOn's
 * foreground location service, so the phone can be locked for the whole ride.
 */
public class RideWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "rodeon_widget";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(context, manager, id);
    }

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, RideWidgetProvider.class));
        for (int id : ids) render(context, manager, id);
    }

    static void render(Context context, AppWidgetManager manager, int id) {
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean on = p.getBoolean("on", false);
        String title = p.getString("title", on ? "Ride ON" : "Ride OFF");
        String subtitle = p.getString("subtitle", on ? "Tap STOP to end the ride" : "Tap START to begin a journey");

        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_ride);
        v.setTextViewText(R.id.widget_title, title);
        v.setTextViewText(R.id.widget_subtitle, subtitle);
        v.setTextViewText(R.id.widget_button, on ? "STOP" : "START");
        v.setInt(R.id.widget_button, "setBackgroundResource", on ? R.drawable.widget_btn_stop : R.drawable.widget_btn_start);
        v.setInt(R.id.widget_dot, "setBackgroundResource", on ? R.drawable.widget_dot_on : R.drawable.widget_dot_off);

        Intent toggle = new Intent(Intent.ACTION_VIEW, Uri.parse("rodeon://toggle"));
        toggle.setClassName(context, context.getPackageName() + ".WidgetToggle");
        toggle.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.widget_button, PendingIntent.getActivity(context, 1, toggle, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.widget_info, PendingIntent.getActivity(context, 2, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        manager.updateAppWidget(id, v);
    }
}
