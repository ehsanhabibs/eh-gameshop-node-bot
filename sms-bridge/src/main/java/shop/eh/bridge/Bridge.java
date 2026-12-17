package shop.eh.bridge;

import android.app.Application;
import android.net.ConnectivityManager;
import android.net.Network;

// While the process is alive, also catch short outages between periodic scans.
// If killed, WorkManager owns the pending network-constrained work.
public class Bridge extends Application {
    @Override public void onCreate() {
        super.onCreate();
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(
            new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network network) {
                    Sync.start(Bridge.this);
                }
            });
    }
}
