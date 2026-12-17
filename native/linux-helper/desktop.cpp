#include "internal.hpp"
#include <atspi/atspi.h>
#include <X11/Xatom.h>
#include <X11/extensions/XTest.h>
#include <X11/keysym.h>
#include <dbus/dbus.h>
#include <optional>
#include <unistd.h>
namespace cw {
Display* display=nullptr;
bool wayland=false;
static int64_t generation=0;
static std::optional<Operation> operation;
static AtspiEventListener* focusListener=nullptr;
static AtspiAccessible* eventFocus=nullptr;
static std::string awaitedFocus;
static bool awaitedSeen=false;
static int64_t lastFocusEvent=0;
static GDBusConnection* systemBus=nullptr;
static std::string sessionPath;
static bool xtest=false;
std::string selectionShortcut(const std::string& id) {return operation && operation->id==id && !operation->pasted && operation->generation==generation && g_get_monotonic_time()<=operation->expires?operation->shortcut:"";}
void invalidateDelivery() { ++generation;operation.reset();selectionRetire(); }
static GVariant* call(const char* path,const char* iface,const char* method,GVariant* args,const GVariantType* type) {
  if(!systemBus) return nullptr;
  GError* error=nullptr;
  auto result=g_dbus_connection_call_sync(systemBus,"org.freedesktop.login1",path,iface,method,args,type,G_DBUS_CALL_FLAGS_NONE,300,nullptr,&error);
  g_clear_error(&error);return result;
}
static void findSession() {
  auto env=g_getenv("XDG_SESSION_ID");
  auto result=env ? call("/org/freedesktop/login1","org.freedesktop.login1.Manager","GetSession",g_variant_new("(s)",env),G_VARIANT_TYPE("(o)")) : nullptr;
  if(result) { const char* path;g_variant_get(result,"(&o)",&path);sessionPath=path;g_variant_unref(result);return; }
  result=call("/org/freedesktop/login1","org.freedesktop.login1.Manager","GetUser",g_variant_new("(u)",getuid()),G_VARIANT_TYPE("(o)"));
  if(!result) return;
  const char* path;g_variant_get(result,"(&o)",&path);
  auto prop=call(path,"org.freedesktop.DBus.Properties","Get",g_variant_new("(ss)","org.freedesktop.login1.User","Display"),G_VARIANT_TYPE("(v)"));
  g_variant_unref(result);
  if(!prop)return;
  GVariant* boxed;g_variant_get(prop,"(v)",&boxed);const char* id;const char* session;
  if(g_variant_is_of_type(boxed,G_VARIANT_TYPE("(so)"))) {g_variant_get(boxed,"(&s&o)",&id,&session);sessionPath=session;}
  g_variant_unref(boxed);g_variant_unref(prop);
}
static bool screenSaverActive() {
  auto bus=g_bus_get_sync(G_BUS_TYPE_SESSION,nullptr,nullptr);if(!bus)return true;
  auto result=g_dbus_connection_call_sync(bus,"org.gnome.ScreenSaver","/org/gnome/ScreenSaver","org.gnome.ScreenSaver","GetActive",nullptr,G_VARIANT_TYPE("(b)"),G_DBUS_CALL_FLAGS_NONE,300,nullptr,nullptr);
  g_object_unref(bus);if(!result)return true;
  gboolean active=true;g_variant_get(result,"(b)",&active);g_variant_unref(result);return active;
}
bool seatActive() {
  if(sessionPath.empty()) return false;
  auto result=call(sessionPath.c_str(),"org.freedesktop.DBus.Properties","GetAll",g_variant_new("(s)","org.freedesktop.login1.Session"),G_VARIANT_TYPE("(a{sv})"));
  if(!result)return false;
  GVariant* props;g_variant_get(result,"(@a{sv})",&props);gboolean active=false,locked=true;
  bool known=g_variant_lookup(props,"Active","b",&active) && g_variant_lookup(props,"LockedHint","b",&locked);
  g_variant_unref(props);g_variant_unref(result);
  return known && active && (!locked || !screenSaverActive());
}
bool accessibilityEnabled(bool request) {
  GError* error=nullptr;
  auto bus=g_bus_get_sync(G_BUS_TYPE_SESSION,nullptr,&error);
  g_clear_error(&error);if(!bus)return false;
  if(request) {
    auto result=g_dbus_connection_call_sync(bus,"org.a11y.Bus","/org/a11y/bus","org.freedesktop.DBus.Properties","Set",g_variant_new("(ssv)","org.a11y.Status","IsEnabled",g_variant_new_boolean(true)),G_VARIANT_TYPE_UNIT,G_DBUS_CALL_FLAGS_NONE,1000,nullptr,&error);
    g_clear_error(&error);if(result)g_variant_unref(result);
  }
  auto result=g_dbus_connection_call_sync(bus,"org.a11y.Bus","/org/a11y/bus","org.freedesktop.DBus.Properties","Get",g_variant_new("(ss)","org.a11y.Status","IsEnabled"),G_VARIANT_TYPE("(v)"),G_DBUS_CALL_FLAGS_NONE,1000,nullptr,&error);
  bool enabled=false;
  if(result) {GVariant* value;g_variant_get(result,"(v)",&value);enabled=g_variant_is_of_type(value,G_VARIANT_TYPE_BOOLEAN) && g_variant_get_boolean(value);g_variant_unref(value);g_variant_unref(result);}
  g_clear_error(&error);g_object_unref(bus);return enabled;
}
void desktopInit() {
  wayland=std::string(g_getenv("XDG_SESSION_TYPE")?g_getenv("XDG_SESSION_TYPE"):"")=="wayland" || g_getenv("WAYLAND_DISPLAY");
  auto gdk=gdk_display_get_default();
  if(gdk && GDK_IS_X11_DISPLAY(gdk)) display=GDK_DISPLAY_XDISPLAY(gdk);
  GError* error=nullptr;systemBus=g_bus_get_sync(G_BUS_TYPE_SYSTEM,nullptr,&error);g_clear_error(&error);findSession();
  if(display) {int a,b,c,d;xtest=XTestQueryExtension(display,&a,&b,&c,&d);}
  if(atspi_init()==0) {
    atspi_set_timeout(200,200);
    focusListener=atspi_event_listener_new(+[](AtspiEvent* event,void*) {
      invalidateDelivery();lastFocusEvent=g_get_monotonic_time();
      if(eventFocus) {g_object_unref(eventFocus);eventFocus=nullptr;}
      if(event->source && event->detail1 && g_str_has_prefix(event->type,"object:state-changed:focused")) {
        eventFocus=ATSPI_ACCESSIBLE(g_object_ref(event->source));
        if(!awaitedFocus.empty() && accessibleIdentity(eventFocus)==awaitedFocus)awaitedSeen=true;
      }
    },nullptr,nullptr);
    atspi_event_listener_register(focusListener,"object:state-changed:focused",nullptr);
    atspi_event_listener_register(focusListener,"window:activate",nullptr);
  }
}
static Atom atomActiveWindow = None;
static Atom atomWmPid = None;
static unsigned long property(Window w, Atom atom, Atom type) {
  if(atom==None)return 0;
  Atom actual;int format;unsigned long count,left;unsigned char* bytes=nullptr;unsigned long value=0;
  if(XGetWindowProperty(display,w,atom,0,1,False,type,&actual,&format,&count,&left,&bytes)==Success && actual==type && format==32 && count==1) value=*reinterpret_cast<unsigned long*>(bytes);
  if(bytes)XFree(bytes);
  return value;
}
Target frontmost() {
  Target t;if(!display || wayland)return t;
  if(atomActiveWindow==None)atomActiveWindow=XInternAtom(display,"_NET_ACTIVE_WINDOW",False);
  if(atomWmPid==None)atomWmPid=XInternAtom(display,"_NET_WM_PID",False);
  t.window=property(DefaultRootWindow(display),atomActiveWindow,XA_WINDOW);
  if(!t.window)return {};
  t.pid=property(t.window,atomWmPid,XA_CARDINAL);
  if(t.pid<=0)return {};
  XClassHint hint{};if(XGetClassHint(display,t.window,&hint)) {if(hint.res_class)t.name=hint.res_class;if(hint.res_class)XFree(hint.res_class);if(hint.res_name)XFree(hint.res_name);}
  return t;
}
void describeTarget(JsonObject* o,const Target& t) {
  if(!t.window || !t.pid) {json_object_set_null_member(o,"pid");json_object_set_null_member(o,"windowId");return;}
  number(o,"pid",t.pid);number(o,"windowId",t.window);text(o,"bundleId",t.name);text(o,"name",t.name);
}
static AtspiAccessible* findFocus(AtspiAccessible* node,int depth,int& budget,int64_t deadline) {
  if(!node || depth>32 || --budget<0 || g_get_monotonic_time()>deadline)return nullptr;
  atspi_accessible_clear_cache(node);
  GError* error=nullptr;
  if(atspi_accessible_get_role(node,&error)==ATSPI_ROLE_FRAME) {
    auto attributes=atspi_accessible_get_attributes(node,&error);
    if(attributes)g_hash_table_unref(attributes);
  }
  if(error){g_clear_error(&error);return nullptr;}
  auto states=atspi_accessible_get_state_set(node);
  bool focus=states && atspi_state_set_contains(states,ATSPI_STATE_FOCUSED) && !atspi_state_set_contains(states,ATSPI_STATE_DEFUNCT);
  if(states)g_object_unref(states);
  if(focus)return ATSPI_ACCESSIBLE(g_object_ref(node));
  int count=atspi_accessible_get_child_count(node,&error);if(error){g_clear_error(&error);return nullptr;}
  for(int i=0;i<count && budget>0;++i) {
    auto child=atspi_accessible_get_child_at_index(node,i,&error);if(error){g_clear_error(&error);continue;}
    auto found=findFocus(child,depth+1,budget,deadline);if(child)g_object_unref(child);if(found)return found;
  }
  return nullptr;
}
static AtspiAccessible* ownedEventFocus() { return eventFocus?ATSPI_ACCESSIBLE(g_object_ref(eventFocus)):nullptr; }
AtspiAccessible* focusedAccessible(const Target& target) {
  if(!target.pid || wayland || !focusListener)return nullptr;
  AtspiAccessible* focus=nullptr;
  GError* error=nullptr;
  if(auto candidate=ownedEventFocus()) {
    atspi_accessible_clear_cache(candidate);
    auto states=atspi_accessible_get_state_set(candidate);
    bool valid=states && atspi_state_set_contains(states,ATSPI_STATE_FOCUSED) && !atspi_state_set_contains(states,ATSPI_STATE_DEFUNCT);
    if(states)g_object_unref(states);
    auto pid=atspi_accessible_get_process_id(candidate,&error);
    if(valid && !error && pid==static_cast<guint>(target.pid))focus=candidate;else g_object_unref(candidate);
    g_clear_error(&error);
  }
  if(focus)return focus;
  auto desktop=atspi_get_desktop(0);if(!desktop)return nullptr;
  int count=atspi_accessible_get_child_count(desktop,&error);g_clear_error(&error);
  auto deadline=g_get_monotonic_time()+1200000;
  for(int i=0;i<count && i<256 && !focus && g_get_monotonic_time()<deadline;++i) {
    auto app=atspi_accessible_get_child_at_index(desktop,i,&error);if(error){g_clear_error(&error);continue;}
    if(app && atspi_accessible_get_process_id(app,&error)==static_cast<guint>(target.pid)) {int budget=2048;focus=findFocus(app,0,budget,deadline);}
    g_clear_error(&error);if(app)g_object_unref(app);
  }
  g_object_unref(desktop);return focus;
}
std::string accessibleIdentity(AtspiAccessible* element) {
  auto obj=ATSPI_OBJECT(element);return obj->path && obj->app && obj->app->bus_name?std::string(obj->app->bus_name)+":"+obj->path:"";
}
Field describeField(AtspiAccessible* focus) {
  Field field;GError* error=nullptr;
  auto role=atspi_accessible_get_role(focus,&error);if(error){g_clear_error(&error);return field;}
  field.protectedInput=role==ATSPI_ROLE_PASSWORD_TEXT;
  bool textRole=role==ATSPI_ROLE_TEXT || role==ATSPI_ROLE_ENTRY || role==ATSPI_ROLE_PASSWORD_TEXT;
  auto states=atspi_accessible_get_state_set(focus);
  textRole=textRole || (role==ATSPI_ROLE_SECTION && states && atspi_state_set_contains(states,ATSPI_STATE_EDITABLE));
  field.known=textRole && states && atspi_state_set_contains(states,ATSPI_STATE_ENABLED) && atspi_state_set_contains(states,ATSPI_STATE_SENSITIVE);
  field.editable=states && atspi_state_set_contains(states,ATSPI_STATE_EDITABLE);
  field.identity=accessibleIdentity(focus);
  auto name=atspi_role_get_name(role);if(name)field.role=name;g_free(name);
  if(states)g_object_unref(states);
  return field;
}
Field focused(const Target& target) {
  auto focus=focusedAccessible(target);if(!focus)return {};
  auto field=describeField(focus);g_object_unref(focus);return field;
}
void awaitFocus(const std::string& identity) { awaitedFocus=identity;awaitedSeen=false; }
void settleFocus() {
  auto bus=static_cast<DBusConnection*>(atspi_get_a11y_bus());
  for(auto end=g_get_monotonic_time()+500000;bus && g_get_monotonic_time()<end;) {
    if(awaitedSeen && g_get_monotonic_time()-lastFocusEvent>=50000)break;
    if(!dbus_connection_read_write_dispatch(bus,10))break;
  }
  awaitedFocus.clear();
}
JsonObject* checkDelivery(JsonObject* args) {
  selectionRetire();operation.reset();auto o=object();auto t=frontmost();auto intent=string(args,"intent");auto shortcut=string(args,"shortcut");
  auto outcome=[&](const char* kind,const char* reason) {text(o,"kind",kind);text(o,"reason",reason);return o;};
  if((intent!="automatic" && intent!="replay") || (shortcut!="ctrl-v" && shortcut!="ctrl-shift-v" && shortcut!="shift-insert")) return outcome("copy","unverified-target");
  auto captureId=string(args,"captureId");auto locked=captureId.empty()?std::string():capturedIdentity(captureId);
  if(!captureId.empty() && locked.empty()) return outcome("copy","unverified-target");
  auto expected=child(args,"expected");
  if(!t.window || !t.pid || (intent=="automatic" && (!expected || integer(expected,"windowId")<=0 || integer(expected,"pid")<=0))) return outcome("copy","unverified-target");
  if(intent=="automatic" && (integer(expected,"windowId")!=static_cast<int64_t>(t.window) || integer(expected,"pid")!=t.pid)) return outcome("blocked","focus-changed");
  auto f=focused(t);
  if(f.protectedInput)return outcome("blocked","protected-input");
  if(!f.known || !f.editable || f.identity.empty())return outcome("copy","unverified-target");
  if(modifierFlags()!=0)return outcome("blocked","modifiers-held");
  if(!xtest || !seatActive())return outcome("copy","posting-unavailable");
  if(!locked.empty() && f.identity!=locked)return outcome("blocked","focus-changed");
  gchar* id=g_uuid_string_random();Operation op;op.id=id;g_free(id);op.target=t;op.field=f;op.generation=generation;op.shortcut=shortcut;op.expires=g_get_monotonic_time()+5000000;operation=op;
  text(o,"kind","allowed");text(o,"operationId",op.id);describeTarget(o,t);return o;
}
Post post(JsonObject* args,bool submit) {
  if(!operation || string(args,"operationId")!=operation->id || !display || wayland)return Post::Refused;
  auto op=*operation;
  if(g_get_monotonic_time()>op.expires || generation!=op.generation || op.pasted!=submit || !seatActive() || modifierFlags()!=0) {operation.reset();return Post::Refused;}
  auto target=frontmost();auto field=focused(target);
  if(target.window!=op.target.window || target.pid!=op.target.pid || !field.known || !field.editable || field.protectedInput || field.identity!=op.field.identity || generation!=op.generation) {operation.reset();return Post::Refused;}
  KeySym key=XK_v;std::vector<KeySym> modifiers;
  if(submit) {
    auto mode=string(args,"mode");if(mode!="enter" && mode!="primary-enter")return Post::Refused;
    key=XK_Return;if(mode=="primary-enter")modifiers.push_back(XK_Control_L);
  } else if(op.shortcut=="shift-insert") { key=XK_Insert;modifiers.push_back(XK_Shift_L); }
  else {modifiers.push_back(XK_Control_L);if(op.shortcut=="ctrl-shift-v")modifiers.push_back(XK_Shift_L);}
  auto keycode=XKeysymToKeycode(display,key);if(!keycode)return Post::Refused;
  for(auto modifier:modifiers)if(!XKeysymToKeycode(display,modifier))return Post::Refused;
  XGrabServer(display);
  auto finalTarget=frontmost();
  if(finalTarget.window!=op.target.window || finalTarget.pid!=op.target.pid || (!submit && !selectionCanPost(op.id,string(args,"transactionId")))) {XUngrabServer(display);XFlush(display);return Post::Refused;}
  if(outsideCapture(args)) {XUngrabServer(display);XFlush(display);return Post::FocusChanged;}
  fence(true);
  for(auto modifier:modifiers)XTestFakeKeyEvent(display,XKeysymToKeycode(display,modifier),True,CurrentTime);
  XTestFakeKeyEvent(display,keycode,True,CurrentTime);XTestFakeKeyEvent(display,keycode,False,CurrentTime);
  for(auto it=modifiers.rbegin();it!=modifiers.rend();++it)XTestFakeKeyEvent(display,XKeysymToKeycode(display,*it),False,CurrentTime);
  XSync(display,False);XUngrabServer(display);XFlush(display);fence(false);
  if(!submit)selectionPosted();
  if(operation) {if(submit)operation.reset();else operation->pasted=true;}
  return Post::Posted;
}
void shutdownDesktop() {
  if(focusListener) {atspi_event_listener_deregister(focusListener,"object:state-changed:focused",nullptr);atspi_event_listener_deregister(focusListener,"window:activate",nullptr);g_object_unref(focusListener);}
  if(eventFocus)g_object_unref(eventFocus);
  atspi_exit();if(systemBus)g_object_unref(systemBus);
}
}
