package app.rodeon.rider;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        dropForgedToggle(getIntent());
        registerPlugin(WidgetPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        dropForgedToggle(intent);
        super.onNewIntent(intent);
    }

    /**
     * rodeon://toggle starts or stops a ride. Only the widget may send it, and the widget always goes through the
     * non-exported WidgetToggle alias. The same link from a web page or another app is cleared before the app sees it.
     */
    private void dropForgedToggle(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null || !"rodeon".equals(data.getScheme()) || !"toggle".equals(data.getHost())) return;
        String cls = intent.getComponent() != null ? intent.getComponent().getClassName() : "";
        if (!cls.endsWith(".WidgetToggle")) {
            intent.setData(null);
            intent.setAction(Intent.ACTION_MAIN);
        }
    }
}
