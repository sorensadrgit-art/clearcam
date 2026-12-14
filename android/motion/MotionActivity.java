package org.kinelab.motionwide;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.hardware.camera2.*;
import android.media.Image;
import android.media.ImageReader;
import android.os.*;
import android.util.Range;
import android.util.Size;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.nio.*;
import java.util.*;
import org.tensorflow.lite.Interpreter;

public final class MotionActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private HandlerThread thread;
    private Handler worker;
    private TextView status, readings;
    private ImageView preview;
    private Button wide;
    private volatile int generation;
    private volatile boolean front=true;
    private volatile float wanted=.6f;
    private CameraDevice camera;
    private CameraCaptureSession session;
    private ImageReader reader;
    private Interpreter model;
    private Range<Float> zoom;
    private int orientation;
    private volatile float actual;
    private volatile boolean waiting;
    private long count;
    private boolean resumed;
    private boolean opening;
    private int fullCount;
    private final int[] observations=new int[10];
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final int[][] EDGES={{5,6},{5,7},{7,9},{6,8},{8,10},{5,11},{6,12},
        {11,12},{11,13},{13,15},{12,14},{14,16}};

    public void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        thread=new HandlerThread("Motion inference");
        thread.start();
        worker=new Handler(thread.getLooper());
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xff091827);
        root.setOnApplyWindowInsetsListener((v,i)->{
            Insets e=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            v.setPadding(e.left+16,e.top+12,e.right+16,e.bottom+12);return i;
        });
        status=text(root,"ClearCam Wide  /  Starting camera",17);
        preview=new ImageView(this);
        preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
        root.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
        readings=text(root,"Keep your head, elbows, hips and ankles visible",19);
        LinearLayout bar=new LinearLayout(this);
        root.addView(bar);
        wide=button(bar,"Wide",v->change(.6f));
        button(bar,"1×",v->change(1));
        button(bar,"Flip",v->{front=!front;start();});
        button(bar,"Stop",v->finish());
        text(root,"Experimental  ·  2D angles  ·  Local only",13);
        setContentView(root);
    }
    private TextView text(LinearLayout root,String message,int size) {
        TextView t=new TextView(this);
        t.setTextColor(0xffd3fff5);t.setTextSize(size);t.setText(message);t.setPadding(8,6,8,6);
        root.addView(t);return t;
    }
    private Button button(LinearLayout bar,String label,View.OnClickListener action) {
        Button b=new Button(this);b.setAllCaps(false);b.setText(label);b.setOnClickListener(action);
        bar.addView(b,new LinearLayout.LayoutParams(0,-2,1));return b;
    }
    protected void onResume() {
        super.onResume();
        resumed=true;
        if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)start();
        else requestPermissions(new String[]{Manifest.permission.CAMERA},1);
    }
    public void onRequestPermissionsResult(int code,String[] perms,int[] results) {
        super.onRequestPermissionsResult(code,perms,results);
        if(results.length==0 || results[0]!=PackageManager.PERMISSION_GRANTED)finish();
        else if(resumed && !opening)start();
    }
    protected void onPause(){
        resumed=false;opening=false;generation++;worker.post(this::closeCamera);
        preview.setImageDrawable(null);readings.setText("");super.onPause();
    }
    protected void onDestroy(){
        worker.post(()->{if(model!=null)model.close();});
        thread.quitSafely();super.onDestroy();
    }
    private void closeCamera() {
        if(session!=null)session.close();
        if(camera!=null)camera.close();
        if(reader!=null)reader.close();
        camera=null;session=null;reader=null;
    }
    private void error(int id,String msg){
        if(id!=generation)return;
        closeCamera();
        main.post(()->{if(id==generation){status.setText(msg);readings.setText("");preview.setImageDrawable(null);}});
    }
    private void start(){
        opening=true;
        final int id=++generation;
        final int facing=front?CameraCharacteristics.LENS_FACING_FRONT:CameraCharacteristics.LENS_FACING_BACK;
        final int rotation=getDisplay().getRotation()*90;
        status.setText("Opening camera…");readings.setText("");preview.setImageDrawable(null);
        worker.post(()->{
            closeCamera();
            count=0;fullCount=0;Arrays.fill(observations,0);
            if(id!=generation)return;
            try {
                if(model==null){
                    byte[] bytes;
                    try(InputStream in=getAssets().open("pose.tflite");ByteArrayOutputStream data=new ByteArrayOutputStream()){
                        byte[] chunk=new byte[32768]; int n;
                        while((n=in.read(chunk))!=-1)data.write(chunk,0,n);
                        bytes=data.toByteArray();
                    }
                    ByteBuffer buffer=ByteBuffer.allocateDirect(bytes.length).order(ByteOrder.nativeOrder());
                    buffer.put(bytes);buffer.rewind();
                    model=new Interpreter(buffer,new Interpreter.Options().setNumThreads(3));
                }
                CameraManager manager=getSystemService(CameraManager.class);
                String best=null;float min=Float.MAX_VALUE;
                for(String key:manager.getCameraIdList()){
                    CameraCharacteristics c=manager.getCameraCharacteristics(key);
                    if(!Integer.valueOf(facing).equals(c.get(CameraCharacteristics.LENS_FACING)))continue;
                    Range<Float> range=c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                    float lower=range==null?1f:range.getLower();
                    if(lower<min){min=lower;best=key;zoom=range;}
                }
                if(best==null){error(id,"Camera unavailable. Try Flip.");return;}
                CameraCharacteristics c=manager.getCameraCharacteristics(best);
                orientation=(c.get(CameraCharacteristics.SENSOR_ORIENTATION)+(front?rotation:360-rotation))%360;
                Size chosen=null;double score=Double.MAX_VALUE;
                for(Size size:c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP).getOutputSizes(ImageFormat.YUV_420_888)){
                    double cost=Math.abs(size.getWidth()-640)+2*Math.abs(size.getHeight()-480);
                    if(cost<score){score=cost;chosen=size;}
                }
                if(chosen==null){error(id,"Unsupported camera format");return;}
                wanted=Pose.widest(min,zoom==null?1f:zoom.getUpper());
                final float smallest=wanted;
                main.post(()->{if(id==generation){wide.setText(smallest<1?String.format(Locale.US,"%.1f×",smallest):"Widest");wide.setEnabled(smallest<1);}});
                reader=ImageReader.newInstance(chosen.getWidth(),chosen.getHeight(),ImageFormat.YUV_420_888,3);
                reader.setOnImageAvailableListener(source->frame(id,source),worker);
                manager.openCamera(best,new CameraDevice.StateCallback(){
                    public void onOpened(CameraDevice d){
                        if(id!=generation){d.close();return;}
                        camera=d;
                        try{
                            d.createCaptureSession(Collections.singletonList(reader.getSurface()),new CameraCaptureSession.StateCallback(){
                                public void onConfigured(CameraCaptureSession s){
                                    if(id!=generation){s.close();return;}
                                    session=s;repeat(id);
                                }
                                public void onConfigureFailed(CameraCaptureSession s){error(id,"Camera setup failed");}
                            },worker);
                        }catch(Exception e){error(id,e.toString());}
                    }
                    public void onDisconnected(CameraDevice d){d.close();error(id,"Camera disconnected");}
                    public void onError(CameraDevice d,int problem){d.close();error(id,"Camera error "+problem);}
                },worker);
            }catch(Exception|LinkageError e){error(id,e.toString());}
        });
    }
    private void change(float value){
        final int id=generation;
        worker.post(()->{if(id==generation && session!=null){count=0;fullCount=0;Arrays.fill(observations,0);wanted=value;repeat(id);}});
    }
    private void repeat(int id){
        try{
            CaptureRequest.Builder b=camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            b.addTarget(reader.getSurface());
            if(zoom!=null)b.set(CaptureRequest.CONTROL_ZOOM_RATIO,zoom.clamp(wanted));
            actual=0;
            session.setRepeatingRequest(b.build(),new CameraCaptureSession.CaptureCallback(){
                public void onCaptureCompleted(CameraCaptureSession s,CaptureRequest r,TotalCaptureResult result){
                    if(s!=session||id!=generation)return;
                    Float z=result.get(CaptureResult.CONTROL_ZOOM_RATIO);
                    actual=z==null?0:z;
                }
            },worker);
        }catch(Exception e){error(id,e.toString());}
    }

    private static int clamp(int value){return Math.min(255,Math.max(0,value));}
    private static int sample(Image.Plane plane,ByteBuffer bytes,int x,int y){
        return bytes.get(y*plane.getRowStride()+x*plane.getPixelStride())&255;
    }
    private Bitmap convert(Image image){
        int w=image.getWidth(),h=image.getHeight();
        Image.Plane[] planes=image.getPlanes();
        ByteBuffer y=planes[0].getBuffer(),u=planes[1].getBuffer(),v=planes[2].getBuffer();
        int[] pixels=new int[w*h];
        for(int j=0;j<h;j++)for(int i=0;i<w;i++){
            int l=298*(sample(planes[0],y,i,j)-16);
            int cb=sample(planes[1],u,i/2,j/2)-128,cr=sample(planes[2],v,i/2,j/2)-128;
            pixels[j*w+i]=Color.rgb(clamp((l+409*cr+128)>>8),clamp((l-100*cb-208*cr+128)>>8),clamp((l+516*cb+128)>>8));
        }
        Bitmap raw=Bitmap.createBitmap(pixels,w,h,Bitmap.Config.ARGB_8888);
        Matrix rotation=new Matrix();rotation.postRotate(orientation);
        Bitmap rotated=Bitmap.createBitmap(raw,0,0,w,h,rotation,true);
        Bitmap result=rotated.copy(Bitmap.Config.ARGB_8888,true);
        if(raw!=rotated)raw.recycle();
        rotated.recycle();return result;
    }
    private void frame(int id,ImageReader source){
        if(id!=generation || source!=reader)return;
        try(Image image=source.acquireLatestImage()){
            if(image==null || waiting)return;
            long start=SystemClock.elapsedRealtime();
            Bitmap picture=convert(image);
            int w=picture.getWidth(),h=picture.getHeight(),side=Math.max(w,h);
            float halfW=w/(2f*side),halfH=h/(2f*side);
            Bitmap input=Bitmap.createBitmap(192,192,Bitmap.Config.ARGB_8888);
            Canvas scaled=new Canvas(input);
            scaled.drawColor(Color.BLACK);
            scaled.translate(96,96);
            scaled.scale(192f/side,192f/side);
            scaled.drawBitmap(picture,-w/2f,-h/2f,new Paint(Paint.FILTER_BITMAP_FLAG));
            int[] rgb=new int[192*192];
            input.getPixels(rgb,0,192,0,0,192,192);input.recycle();
            ByteBuffer tensor=ByteBuffer.allocateDirect(rgb.length*3).order(ByteOrder.nativeOrder());
            for(int pixel:rgb)tensor.put((byte)(pixel>>16)).put((byte)(pixel>>8)).put((byte)pixel);
            tensor.rewind();
            float[][][][] out=new float[1][1][17][3];
            model.run(tensor,out);
            float[][] points=out[0][0];
            Canvas canvas=new Canvas(picture);
            canvas.translate(w/2f,h/2f);
            float[] x=new float[17],y=new float[17];
            boolean[] visible=new boolean[17];
            boolean full=true;
            for(int i=0;i<17;i++){
                x[i]=(points[i][1]-.5f)*side;y[i]=(points[i][0]-.5f)*side;
                visible[i]=Pose.visible(points,i,halfW,halfH);
                if(i==0||i>=5)full&=visible[i];
            }
            paint.setColor(0xff46efde);paint.setStrokeWidth(4);
            for(int[] e:EDGES)if(visible[e[0]]&&visible[e[1]])
                canvas.drawLine(x[e[0]],y[e[0]],x[e[1]],y[e[1]],paint);
            paint.setColor(0xffffcf58);
            for(int i=0;i<17;i++)if(visible[i])canvas.drawCircle(x[i],y[i],5,paint);
            if(full)fullCount++;
            String[] labels={"Knee","Hip","Shoulder","Elbow"};
            StringBuilder values=new StringBuilder();
            for(int i=0;i<8;i++){
                int angle=Pose.angle(points,i,halfW,halfH);
                if(angle>=0)observations[i]++;
                if(i%2==0)values.append(i==0?"":"\n").append(labels[i/2]).append("    L ");
                else values.append("    R ");
                values.append(angle<0?"—":angle+"°");
            }
            StringBuilder tilt=new StringBuilder();
            for(int sideIndex=0;sideIndex<2;sideIndex++){
                int degrees=Pose.tilt(points,sideIndex,halfW,halfH);
                if(degrees>=0){
                    observations[8+sideIndex]++;
                    tilt.append(sideIndex==0?" L ":" R ").append(degrees).append("°");
                }
            }
            if(tilt.length()>0)values.append("\nArm tilt (screen)").append(tilt);
            long elapsed=SystemClock.elapsedRealtime()-start;
            String zoomLabel=actual>0?String.format(Locale.US,"%.1f×",actual):"Checking zoom";
            String cue=full?"Full body in view":!visible[11]||!visible[12]?"Show hips for shoulders":
                    !visible[15]||!visible[16]?"Show both ankles":"Show head and hands";
            String msg=(front?"Front ":"Rear ")+zoomLabel+"  ·  "+cue+"  ·  "+elapsed+" ms";
            if(++count%10==0)android.util.Log.i("WideMotion",(front?"front ":"rear ")+zoomLabel+" frames="+count+" full="+fullCount+" observed="+Arrays.toString(observations));
            waiting=true;
            main.post(()->{
                waiting=false;
                if(id!=generation)return;
                preview.setScaleX(front?-1:1);
                preview.setImageBitmap(picture);status.setText(msg);readings.setText(values);
            });
        }catch(Exception e){error(id,e.toString());}
    }
}
