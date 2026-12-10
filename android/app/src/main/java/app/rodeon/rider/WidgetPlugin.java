package app.rodeon.rider;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the web app update the home-screen widget and offer to pin it. */
@CapacitorPlugin(name = "RodeOnWidget")
public class WidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        ctx.getSharedPreferences(RideWidgetProvider.PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("on", Boolean.TRUE.equals(call.getBoolean("on", false)))
            .putString("title", call.getString("title", ""))
            .putString("subtitle", call.getString("subtitle", ""))
            .apply();
        RideWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        AppWidgetManager m = AppWidgetManager.getInstance(getContext());
        JSObject r = new JSObject();
        r.put("installed", m.getAppWidgetIds(new ComponentName(getContext(), RideWidgetProvider.class)).length > 0);
        r.put("canPin", Build.VERSION.SDK_INT >= 26 && m.isRequestPinAppWidgetSupported());
        call.resolve(r);
    }

    @PluginMethod
    public void pin(PluginCall call) {
        AppWidgetManager m = AppWidgetManager.getInstance(getContext());
        boolean ok = Build.VERSION.SDK_INT >= 26 && m.isRequestPinAppWidgetSupported()
            && m.requestPinAppWidget(new ComponentName(getContext(), RideWidgetProvider.class), null, null);
        JSObject r = new JSObject();
        r.put("requested", ok);
        call.resolve(r);
    }

    @PluginMethod
    public void moveToBack(PluginCall call) {
        if (getActivity() != null) getActivity().moveTaskToBack(true);
        call.resolve();
    }
}
