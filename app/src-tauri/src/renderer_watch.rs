// WebKitGTK can continue displaying its last frame when the content process
// stops responding. Only probe after actual input, without consuming the event.
use gtk::{gio, glib, prelude::*};
use std::{
    cell::RefCell,
    rc::Rc,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tauri::Manager;
use webkit2gtk::{WebView, WebViewExt};

use crate::{CloseGuard, Launch};

const SAMPLE_INTERVAL: Duration = Duration::from_secs(4);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Default)]
struct Watch {
    last_probe: Option<Instant>,
    active: bool,
    timeout: Option<glib::SourceId>,
    cancel: Option<gio::Cancellable>,
    prompt: Option<gtk::MessageDialog>,
}

impl Watch {
    fn begin(&mut self, started: Instant) -> bool {
        if self.active || self.last_probe.is_some_and(|last| started.duration_since(last) < SAMPLE_INTERVAL) {
            return false;
        }
        self.last_probe = Some(started);
        self.active = true;
        true
    }

    fn is_pending(&self, started: Instant) -> bool {
        self.active && self.last_probe == Some(started)
    }
}

fn finish(watch: &Rc<RefCell<Watch>>, started: Instant) {
    let (timer, cancel, prompt) = {
        let mut state = watch.borrow_mut();
        if !state.is_pending(started) {
            return;
        }
        state.active = false;
        (state.timeout.take(), state.cancel.take(), state.prompt.take())
    };
    if let Some(timer) = timer {
        timer.remove();
    }
    if let Some(cancel) = cancel {
        cancel.cancel();
    }
    if let Some(prompt) = prompt {
        prompt.hide();
        prompt.close();
    }
}

fn offer_recovery(web: &WebView, app: &tauri::AppHandle, watch: &Rc<RefCell<Watch>>, started: Instant) {
    let parent = web.toplevel().and_then(|w| w.downcast::<gtk::Window>().ok());
    let Some(parent) = parent.filter(|w| w.is_active()) else {
        finish(watch, started);
        return;
    };
    if app.state::<CloseGuard>().pending_id().is_some() || !app.state::<Launch>().ready.load(Ordering::SeqCst) {
        finish(watch, started);
        return;
    }
    let prompt = gtk::MessageDialog::new(Some(&parent), gtk::DialogFlags::DESTROY_WITH_PARENT,
        gtk::MessageType::Warning, gtk::ButtonsType::None, "方寸页面尚未响应");
    prompt.set_secondary_text(Some("可以继续等待。重新载入会打开已保存的笔记，最近尚未保存的编辑可能丢失。"));
    prompt.add_button("继续等待", gtk::ResponseType::Cancel);
    prompt.add_button("重新载入", gtk::ResponseType::Accept);
    prompt.set_default_response(gtk::ResponseType::Cancel);
    let watch_for_response = watch.clone();
    let weak = web.downgrade();
    let app = app.clone();
    prompt.connect_response(move |_, response| {
        if !watch_for_response.borrow().is_pending(started) {
            return;
        }
        finish(&watch_for_response, started);
        if response == gtk::ResponseType::Accept && app.state::<CloseGuard>().pending_id().is_none() {
            if let Some(web) = weak.upgrade() {
                web.terminate_web_process();
            }
        }
    });
    watch.borrow_mut().prompt = Some(prompt.clone());
    prompt.show();
}

fn probe(web: &WebView, app: &tauri::AppHandle, watch: &Rc<RefCell<Watch>>) {
    if !app.state::<Launch>().ready.load(Ordering::SeqCst) {
        return;
    }
    let started = Instant::now();
    let cancel = {
        let mut state = watch.borrow_mut();
        if !state.begin(started) {
            return;
        }
        let cancel = gio::Cancellable::new();
        state.cancel = Some(cancel.clone());
        cancel
    };
    let weak = web.downgrade();
    let pending = watch.clone();
    let app = app.clone();
    let timer = glib::timeout_add_local_once(RESPONSE_TIMEOUT, move || {
        pending.borrow_mut().timeout.take();
        if let Some(web) = weak.upgrade() {
            offer_recovery(&web, &app, &pending, started);
        }
    });
    watch.borrow_mut().timeout = Some(timer);
    let completed = watch.clone();
    #[allow(deprecated)]
    web.run_javascript("void 0", Some(&cancel), move |_| finish(&completed, started));
}

pub fn install(web: &WebView, app: &tauri::AppHandle) {
    let watch = Rc::new(RefCell::new(Watch::default()));
    let mouse = watch.clone();
    let mouse_app = app.clone();
    web.connect_button_press_event(move |web, _| {
        probe(web, &mouse_app, &mouse);
        glib::Propagation::Proceed
    });
    let key_app = app.clone();
    web.connect_key_press_event(move |web, _| {
        probe(web, &key_app, &watch);
        glib::Propagation::Proceed
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_probe_at_a_time_and_delayed_replies_do_not_dismiss_a_later_probe() {
        let watch = Rc::new(RefCell::new(Watch::default()));
        let first = Instant::now();
        let second = first + RESPONSE_TIMEOUT;
        assert!(watch.borrow_mut().begin(first));
        assert!(!watch.borrow_mut().begin(second));
        finish(&watch, first);
        assert!(!watch.borrow_mut().begin(first + Duration::from_millis(200)));
        assert!(watch.borrow_mut().begin(second));
        finish(&watch, first);
        assert!(watch.borrow().is_pending(second));
        finish(&watch, second);
        assert!(!watch.borrow().active);
    }
}
