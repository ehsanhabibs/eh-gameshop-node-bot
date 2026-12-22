package shop.eh.bridge;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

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
            tab(root,"Diagnostics").performClick();
            assertTrue(text(root,"System health").isShown());
            assertTrue((screen.getWindow().getAttributes().flags&
                android.view.WindowManager.LayoutParams.FLAG_SECURE)!=0);
        }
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
