use std::sync::atomic::{AtomicU64, Ordering};
#[derive(Default)]
pub struct CloseGuard { next: AtomicU64, pending: AtomicU64, dialog: AtomicU64 }
impl CloseGuard {
    pub fn begin(&self) -> Option<u64> {
        let id=self.next.fetch_add(1,Ordering::SeqCst)+1;
        self.pending.compare_exchange(0,id,Ordering::SeqCst,Ordering::SeqCst).ok().map(|_|id)
    }
    pub fn pending_id(&self) -> Option<u64> { Some(self.pending.load(Ordering::SeqCst)).filter(|id| *id != 0) }
    pub fn finish(&self,id:u64) -> bool { id!=0 && self.pending.compare_exchange(id,0,Ordering::SeqCst,Ordering::SeqCst).is_ok() }
    pub fn prompt(&self,id:u64) -> bool {
        self.pending.load(Ordering::SeqCst)==id && self.dialog.swap(id,Ordering::SeqCst)!=id
    }
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn stale_save_cannot_close_a_later_request() {
        let guard=CloseGuard::default(); let first=guard.begin().unwrap();
        assert!(guard.begin().is_none()); assert!(guard.prompt(first)); assert!(!guard.prompt(first));
        assert!(guard.finish(first)); let second=guard.begin().unwrap();
        assert!(!guard.finish(first)); assert!(!guard.prompt(first)); assert!(guard.finish(second));
        assert!(!guard.finish(0));
    }
}
