import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../../services/toast.service';

/** Muestra el aviso de ToastService. Va una sola vez, en el shell del panel. */
@Component({
  selector: 'app-toast-host',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './toast-host.html',
  styleUrl: './toast-host.scss',
})
export class ToastHostComponent {
  protected readonly toasts = inject(ToastService);

  protected undo(): void {
    void this.toasts.undo();
  }
}
