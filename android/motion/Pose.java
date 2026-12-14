package org.kinelab.motionwide;

final class Pose {
    // MoveNet uses square input, normalized y, x and confidence.
    static final int[][] CHAINS = {
        {11,13,15},{12,14,16},{5,11,13},{6,12,14},
        {7,5,11},{8,6,12},{5,7,9},{6,8,10}
    };
    static boolean visible(float[][] p, int i, float halfWidth, float halfHeight) {
        return p[i][2] >= .4f && Math.abs(p[i][1]-.5f) <= halfWidth &&
                Math.abs(p[i][0]-.5f) <= halfHeight;
    }
    static int angle(float[][] p, int index, float w, float h) {
        int[] t = CHAINS[index];
        for(int i:t) if(!visible(p,i,w,h)) return -1;
        float[] a=p[t[0]], b=p[t[1]], c=p[t[2]];
        double x=a[1]-b[1], y=a[0]-b[0], u=c[1]-b[1], v=c[0]-b[0];
        if(Math.min(Math.hypot(x,y),Math.hypot(u,v)) < .035) return -1;
        double interior=Math.toDegrees(Math.atan2(Math.abs(x*v-y*u),x*u+y*v));
        return (int)Math.round(index==4 || index==5 ? interior : 180-interior);
    }
    static int tilt(float[][] p,int side,float w,float h) {
        int shoulder=5+side, elbow=7+side;
        if(visible(p,11+side,w,h) || !visible(p,shoulder,w,h) || !visible(p,elbow,w,h))return -1;
        double dx=p[elbow][1]-p[shoulder][1], dy=p[elbow][0]-p[shoulder][0];
        return Math.hypot(dx,dy)<.035 ? -1 : (int)Math.round(Math.toDegrees(Math.atan2(Math.abs(dx),dy)));
    }
    static float widest(float min, float max) {
        return Math.min(max, Math.max(.6f,min));
    }
}
