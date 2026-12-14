package org.kinelab.motionwide;
public class PoseTest {
    public static void main(String[] args) {
        if(Pose.widest(.6f,10)!=.6f || Pose.widest(1,8)!=1) throw new AssertionError("zoom");
        for(int i=0;i<8;i++){
            float[][] p=new float[17][3];
            int[] chain=Pose.CHAINS[i];
            p[chain[0]]=new float[]{.2f,.5f,.9f};
            p[chain[1]]=new float[]{.5f,.5f,.9f};
            p[chain[2]]=new float[]{.5f,.7f,.9f};
            if(Pose.angle(p,i,.375f,.5f)!=90)throw new AssertionError("right angle");
            p[chain[2]][1]=.95f;
            if(Pose.angle(p,i,.375f,.5f)!=-1)throw new AssertionError("padding");
            p[chain[2]]=new float[]{.7f,.5f,.9f};
            if(Pose.angle(p,i,.5f,.5f)!=(i==4||i==5?180:0))throw new AssertionError("convention");
            p[chain[1]][2]=.1f;
            if(Pose.angle(p,i,.5f,.5f)!=-1)throw new AssertionError("hidden point");
        }
    }
}
