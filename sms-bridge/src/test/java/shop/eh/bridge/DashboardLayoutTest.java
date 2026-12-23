package shop.eh.bridge;

import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.TextView;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.util.ReflectionHelpers;

import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk={35,36})
public class DashboardLayoutTest {
    @Test @Config(qualifiers="w360dp-h740dp-notnight")
    public void lightPhoneShowsCompactNavigationAndDistinctTotals() {
        verifyDashboard(Color.rgb(244,245,247));
    }

    @Test @Config(qualifiers="w360dp-h740dp-night")
    public void obsidianPhoneShowsCompactNavigationAndDistinctTotals() {
        verifyDashboard(Color.rgb(9,11,15));
    }

    @Test @Config(qualifiers="w360dp-h740dp-night")
    public void retainsPaymentsAndSelectedChannelAfterRecreation() {
        try(var controller=Robolectric.buildActivity(Setup.class).setup()) {
            View before=controller.get().findViewById(android.R.id.content);
            tab(before,"Payments").performClick();
            tab(before,"Filter Rocket").performClick();
            controller.recreate();
            View after=controller.get().findViewById(android.R.id.content);
            assertTrue(tab(after,"Payments").isSelected());
            assertTrue(tab(after,"Filter Rocket").isSelected());
            assertFalse(tab(after,"Filter bKash").isSelected());
            assertTrue(captureBlocked(controller.get().getWindow()));
        }
    }

    @Test public void captureIsAvailableOnGeneralPagesButNotForPaymentsOrQueueDetails() {
        try(var controller=Robolectric.buildActivity(Setup.class).setup()) {
            Setup screen=controller.get();
            View root=screen.findViewById(android.R.id.content);
            Window window=screen.getWindow();
            assertTrue(captureBlocked(window));
            tab(root,"Overview").performClick();
            advanceFrames(window);
            assertFalse(captureBlocked(window));

            tab(root,"Payments").performClick();
            assertTrue(captureBlocked(window));
            tab(root,"Diagnostics").performClick();
            assertTrue(captureBlocked(window));
            tab(root,"Payments").performClick();
            advanceFrames(window);
            assertTrue(captureBlocked(window));

            tab(root,"Diagnostics").performClick();
            advanceFrames(window);
            assertFalse(captureBlocked(window));
            text(root,"Run payment format diagnostics").performClick();
            AlertDialog diagnostics=ShadowAlertDialog.getLatestAlertDialog();
            assertFalse(captureBlocked(diagnostics.getWindow()));
            diagnostics.dismiss();

            text(root,"Recovery queue  ›").performClick();
            AlertDialog queue=ShadowAlertDialog.getLatestAlertDialog();
            assertTrue(captureBlocked(queue.getWindow()));
            assertTrue(captureBlocked(window));
            queue.dismiss();
            advanceFrames(window);
            assertFalse(captureBlocked(window));
        }
    }

    @Test public void keyEntryAndAdminAccessRemainProtected() {
        try(var controller=Robolectric.buildActivity(Setup.class).setup()) {
            Setup screen=controller.get();
            View root=screen.findViewById(android.R.id.content);
            Window window=screen.getWindow();
            assertTrue(tab(root,"Settings").isSelected());
            assertTrue(captureBlocked(window));

            Setup.config(screen).edit().putBoolean("enabled",true).putString("sealed","test-ciphertext").commit();
            advanceFrames(window);
            assertFalse(captureBlocked(window));

            text(root,"Manage read-only access  ›").performClick();
            AlertDialog access=ShadowAlertDialog.getLatestAlertDialog();
            assertTrue(captureBlocked(access.getWindow()));
            assertTrue(captureBlocked(window));
            access.dismiss();
            advanceFrames(window);
            assertFalse(captureBlocked(window));

            Setup.config(screen).edit().putBoolean("enabled",false).remove("sealed").commit();
            assertTrue(captureBlocked(window));
        }
    }

    private void verifyDashboard(int canvas) {
        try(var controller=Robolectric.buildActivity(Setup.class).setup()) {
            Setup screen=controller.get();
            View root=((ViewGroup)screen.findViewById(android.R.id.content)).getChildAt(0);
            assertEquals(canvas,((ColorDrawable)root.getBackground()).getColor());
            TextView overview=tab(root,"Overview");
            overview.performClick();
            assertTrue(overview.isSelected());
            assertTrue(text(root,"Received in inbox").isShown());
            assertTrue(text(root,"৳ — verified by server").isShown());
            assertTrue(text(root,"EH SMS AutoVerify").isShown());
            for(String name:new String[]{"Overview","Payments","Diagnostics","Settings"}) {
                TextView view=tab(root,name);
                assertTrue(view.isShown());
                assertNotNull(view.getCompoundDrawablesRelative()[1]);
                int tabWidth=Math.round(86*screen.getResources().getDisplayMetrics().density);
                assertTrue(name,view.getPaint().measureText(name)<tabWidth-view.getPaddingLeft()-view.getPaddingRight());
            }
            tab(root,"Payments").performClick();
            assertTrue(tab(root,"Payments").isSelected());
            assertFalse(text(root,"Received in inbox").isShown());
            assertTrue(captureBlocked(screen.getWindow()));
            tab(root,"Diagnostics").performClick();
            assertTrue(text(root,"System health").isShown());
        }
    }

    private static boolean captureBlocked(Window window) {
        return (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE)!=0;
    }

    private static void advanceFrames(Window window) {
        var main=Shadows.shadowOf(Looper.getMainLooper());
        main.idle();
        // Robolectric's renderer does not submit window frames to Android's compositor.
        List<Runnable> callbacks=ReflectionHelpers.callInstanceMethod(
            window.getDecorView().getViewTreeObserver(),"captureFrameCommitCallbacks");
        if(callbacks!=null)callbacks.forEach(Runnable::run);
        main.idleFor(96,TimeUnit.MILLISECONDS);
    }

    private TextView tab(View view,String target) {
        return find(view,target,true);
    }

    private TextView text(View view,String target) {
        return find(view,target,false);
    }

    private TextView find(View view,String target,boolean description) {
        if(view instanceof TextView&&target.contentEquals(description?
            String.valueOf(view.getContentDescription()):((TextView)view).getText()))return (TextView)view;
        if(view instanceof ViewGroup) {
            ViewGroup group=(ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++) {
                TextView result=find(group.getChildAt(i),target,description);
                if(result!=null)return result;
            }
        }
        return null;
    }
}
