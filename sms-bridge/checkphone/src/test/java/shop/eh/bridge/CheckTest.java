package shop.eh.bridge;

import android.Manifest;
import android.content.pm.PackageManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk={35,36})
public class CheckTest {
    @Test public void onlyReadsSmsAndHandlesDenial() throws Exception {
        Check screen=Robolectric.buildActivity(Check.class).setup().get();
        assertArrayEquals(new String[]{Manifest.permission.READ_SMS},
            screen.getPackageManager().getPackageInfo(screen.getPackageName(),PackageManager.GET_PERMISSIONS).requestedPermissions);
        screen.onRequestPermissionsResult(1,new String[]{Manifest.permission.READ_SMS},new int[]{PackageManager.PERMISSION_DENIED});
        android.view.ViewGroup root=screen.findViewById(android.R.id.content);
        LinearLayout panel=(LinearLayout)((ScrollView)root.getChildAt(0)).getChildAt(0);
        String status=((TextView)panel.getChildAt(panel.getChildCount()-1)).getText().toString();
        assertTrue(status.contains("অনুমতি পাওয়া যায়নি"));
    }

    @Test public void onlyReportsProviderCounts() {
        String message=Check.counts(new int[]{2,4,7});
        assertTrue(message.contains("bKash     2"));
        assertTrue(message.contains("Nagad     4"));
        assertTrue(message.contains("Rocket    7"));
    }
}
